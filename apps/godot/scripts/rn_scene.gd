extends Control
# RN owns account state, object hotspots and paper sheets. Godot owns the live room.
var rooms: Dictionary = {}
var maps: Array[RID] = []
var surface := "interior"
var events: Array = []
var options := {"available": true, "automatic": true, "reduced": false}
var frame_target := Vector2i.ZERO
var frame_surface := ""
var last_anchor: Dictionary = {}
var anchor_elapsed := 0.0
var anchor_clip := ""
var anchor_bounds := Rect2()

func _ready() -> void:
	name = "RNScene"
	resized.connect(_fit)
	mouse_filter = Control.MOUSE_FILTER_STOP
	show_surface("interior")

func _room_frame_drawn() -> void:
	if not is_inside_tree() or surface != frame_surface or not rooms.has(surface):
		return
	# Control.size is in project units (390x844). Match the room's stretched canvas
	# and the actual drawable window to the native view's requested physical pixels.
	var window_pixels := get_window().size
	var canvas_pixels := Vector2i((get_viewport().get_stretch_transform() * Rect2(Vector2.ZERO, size)).size.round())
	if absi(window_pixels.x - frame_target.x) > 1 or absi(window_pixels.y - frame_target.y) > 1:
		return
	if absi(canvas_pixels.x - frame_target.x) > 2 or absi(canvas_pixels.y - frame_target.y) > 2:
		return
	RenderingServer.frame_post_draw.disconnect(_room_frame_drawn)
	_event({"type":"room_frame", "surface":surface, "width":window_pixels.x, "height":window_pixels.y})

func _exit_tree() -> void:
	if RenderingServer.frame_post_draw.is_connected(_room_frame_drawn):
		RenderingServer.frame_post_draw.disconnect(_room_frame_drawn)
	for map in maps:
		NavigationServer2D.free_rid(map)

func dispatch(raw: String) -> bool:
	var input = JSON.parse_string(raw)
	if not input is Dictionary:
		return false
	match input.get("type"):
		"state":
			for key in ["available", "automatic", "reduced"]:
				if not input.get(key) is bool:
					return false
			options = {"available": input.available, "automatic": input.automatic, "reduced": input.reduced}
			for room in rooms.values():
				room.set_options(options.automatic, options.reduced)
				room.pet.set_available(options.available)
				if not options.available: room.life.reset()
		"surface":
			if not input.get("value") in ["home", "interior", "courtyard"]:
				return false
			show_surface(input.value)
		"request_frame":
			if not input.get("surface") in ["interior", "courtyard"]: return false
			var width = input.get("width")
			var height = input.get("height")
			if not (width is float or width is int) or not (height is float or height is int): return false
			if width < 1 or height < 1 or width > 32768 or height > 32768: return false
			frame_surface = input.surface
			frame_target = Vector2i(width, height)
			if not RenderingServer.frame_post_draw.is_connected(_room_frame_drawn):
				RenderingServer.frame_post_draw.connect(_room_frame_drawn)
		"stroke":
			if rooms.has(surface): rooms[surface].life.touch()
		"appearance":
			if not input.get("manifest") is Dictionary or not input.get("paths") is Array or not rooms.has(surface): return false
			return rooms[surface].life.apply_appearance(input.manifest, input.paths, int(input.get("month", 1)))
		"content":
			if not input.get("manifest") is Dictionary or not input.get("paths") is Array or not rooms.has(surface): return false
			return rooms[surface].life.apply_content(input.manifest, input.paths)
		"life":
			if not input.get("value") is Dictionary or not rooms.has(surface): return false
			return rooms[surface].life.apply_snapshot(input.value)
		_:
			return false
	return true

func show_surface(value: String) -> void:
	var next_surface = "interior" if value == "home" else value
	if next_surface == surface and rooms.has(surface): return
	surface = next_surface
	last_anchor = {}
	anchor_clip = ""
	if not rooms.has(surface):
		var room = load("res://scenes/room.tscn").instantiate()
		rooms[surface] = room
		add_child(room)
		room.configure(GameData.read_json("res://data/morning-" + surface + ".json"), GameData.read_json("res://data/morning-pet.json"))
		var life = load("res://scripts/cat_life.gd").new()
		room.add_child(life)
		life.request.connect(func(event, intent_id, target): _event({"type": "life_request", "surface": room.definition.id, "event": event, "intentId": intent_id, "target": target}))
		life.attach(room)
		# Each room has its own navigation map; hidden rooms cannot steal routes.
		var map := NavigationServer2D.map_create()
		NavigationServer2D.map_set_active(map, true)
		maps.append(map)
		room.region.set_navigation_map(map)
		room.pet.navigation.set_navigation_map(map)
		room.set_options(options.automatic, options.reduced)
		room.pet.set_available(options.available)
		room.hint_changed.connect(func(message): _event({"type": "hint", "message": message}))
	for key in rooms:
		rooms[key].visible = key == surface
		rooms[key].process_mode = Node.PROCESS_MODE_INHERIT if key == surface else Node.PROCESS_MODE_DISABLED
	_fit()
	_event({"type": "surface", "value": surface})

func _fit() -> void:
	var factor := maxf(size.x / 390.0, size.y / 844.0)
	for room in rooms.values():
		room.scale = Vector2.ONE * factor
		room.position = (size - Vector2(390, 844) * factor) * 0.5
	last_anchor = {}

func _process(delta: float) -> void:
	anchor_elapsed += delta
	if anchor_elapsed < 0.1 or not rooms.has(surface) or size.x <= 0 or size.y <= 0: return
	anchor_elapsed = 0.0
	var room: HomeRoom = rooms[surface]
	var rect := Rect2()
	if room.life.dynamic.visible:
		var sprite: AnimatedSprite2D = room.life.dynamic
		var texture := sprite.sprite_frames.get_frame_texture("content", sprite.frame)
		if texture: rect = sprite.get_global_transform_with_canvas() * Rect2(sprite.offset - texture.get_size() * 0.5, texture.get_size())
	else:
		var clip_key := surface + ":" + str(room.pet.sprite.animation) + ":" + str(room.pet.sprite.scale)
		if anchor_clip != clip_key:
			anchor_clip = clip_key
			var frames: Array = room.pet.pack.clips[str(room.pet.sprite.animation)].frames
			for i in frames.size():
				var frame: Dictionary = frames[i]
				var bounds := Rect2(-GameData.point(frame.anchor) * room.pet.sprite.scale, Vector2(frame.rect[2], frame.rect[3]) * room.pet.sprite.scale)
				anchor_bounds = bounds if i == 0 else anchor_bounds.merge(bounds)
		var local_bounds := anchor_bounds
		local_bounds.position += room.pet.sprite.position
		rect = room.pet.get_global_transform_with_canvas() * local_bounds
	var value := {"type":"pet_anchor", "surface":surface, "visible":room.pet.is_visible_in_tree() and rect.intersects(Rect2(Vector2.ZERO, size)),
		"x":snappedf(rect.position.x / size.x, 0.0001), "y":snappedf(rect.position.y / size.y, 0.0001),
		"width":snappedf(rect.size.x / size.x, 0.0001), "height":snappedf(rect.size.y / size.y, 0.0001)}
	if value != last_anchor:
		last_anchor = value
		_event(value)

func _gui_input(event: InputEvent) -> void:
	if not rooms.has(surface): return
	var location: Vector2
	if event is InputEventScreenTouch and event.pressed:
		location = event.position
	elif event is InputEventMouseButton and event.pressed and event.button_index == MOUSE_BUTTON_LEFT:
		location = event.position
	else: return
	var room: HomeRoom = rooms[surface]
	room.interact_at((location - room.position) / room.scale)
	accept_event()

func _event(value: Dictionary) -> void:
	if events.size() >= 64: events.pop_front()
	events.append(value)

func take_events() -> String:
	var result := JSON.stringify(events)
	events.clear()
	return result
