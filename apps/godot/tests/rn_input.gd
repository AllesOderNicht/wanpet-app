extends SceneTree

func _initialize() -> void: run.call_deferred()

func click_at(scene: Control, point: Vector2, touch: bool) -> Array:
	scene.take_events()
	var event: InputEvent
	if touch:
		var screen_touch := InputEventScreenTouch.new()
		screen_touch.index = 0
		screen_touch.position = point
		screen_touch.pressed = true
		event = screen_touch
	else:
		var mouse := InputEventMouseButton.new()
		mouse.position = point
		mouse.global_position = point
		mouse.button_index = MOUSE_BUTTON_LEFT
		mouse.pressed = true
		event = mouse
	root.push_input(event)
	event = event.duplicate()
	event.pressed = false
	root.push_input(event)
	await process_frame
	return JSON.parse_string(scene.take_events())

func run() -> void:
	create_timer(30).timeout.connect(func(): push_error("RN input timed out"); quit(1))
	var scene = load("res://scenes/rn_scene.tscn").instantiate()
	root.add_child(scene)
	await process_frame
	var room = scene.rooms.interior
	var value = {"revision":1,"needs":{"hunger":0.2,"fatigue":0.2,"stimulation":0.4,"alertness":0.1},"cushion":"shelter","intent":{"id":"00000000-0000-0000-0000-000000000001","activity":"rest","spot":"shelter","surface":"interior","durationSeconds":30,"protocolVersion":3,"stage":"active"}}
	assert(scene.dispatch(JSON.stringify({"type":"life","value":value})))
	for viewport in [Vector2i(390, 844), Vector2i(430, 932)]:
		root.content_scale_size = viewport
		root.size = viewport
		scene.size = Vector2(viewport)
		scene._fit()
		await process_frame
		for touch in [false, true]:
			var position = room.pet.position
			# Include wall, blank floor, furniture and points beside the pet.
			for x in [30, 95, 180, 270, 350]:
				for y in [160, 350, 480, 550, 620, 710, 790]:
					var events = await click_at(scene, room.get_global_transform_with_canvas() * Vector2(x, y), touch)
					assert(not events.any(func(e): return e.type == "life_request"), "room grid cannot issue actions or chat navigation")
					assert(room.pet.position == position and room.pet.state == "rest")
			var pet_point = room.pet.position + room.pet.hit_rect().get_center()
			var pet_events = await click_at(scene, room.get_global_transform_with_canvas() * pet_point, touch)
			assert(pet_events.any(func(e): return e.type == "hint" and e.message == "轻轻陪着它，不打扰此刻的小日子"), "pet keeps its local interaction")
			var table_events = await click_at(scene, room.get_global_transform_with_canvas() * Vector2(202, 585), touch)
			assert(table_events.any(func(e): return e.type == "hint" and e.message == "邀请它来桌边坐坐，翻一翻小书"), "table keeps its local hint")
			assert(not table_events.any(func(e): return e.type == "life_request"))
	print("RN_INPUT: touch/mouse grids at two sizes, local pet/table hints and no scene action/navigation requests passed")
	scene.queue_free()
	await process_frame
	await physics_frame
	quit()
