extends SceneTree
func _initialize() -> void: run.call_deferred()
func run() -> void:
	var scene = load("res://scenes/rn_scene.tscn").instantiate()
	root.add_child(scene)
	await process_frame
	assert(scene.rooms.has("interior"), "home is the interactive room")
	var original = scene.rooms.interior
	var room_data = GameData.read_json("res://data/morning-interior.json")
	assert(GameData.validate_room(room_data, ["interior", "courtyard"]).is_empty())
	for invalid_video in ["https://example.com/room.ogv", "res://assets/../room.ogv", "res://assets/morning/room.mp4", "res://assets/morning/missing.ogv", 123]:
		var invalid_room = room_data.duplicate(true)
		invalid_room.background_video = invalid_video
		assert(not GameData.validate_room(invalid_room, ["interior", "courtyard"]).is_empty(), "unsupported or missing background video must be rejected")
	assert(original.pet.state == "rest")
	assert(original.pet.sprite.animation == "rest")
	assert(original.pet.sprite.sprite_frames.get_frame_count("rest") == 121)
	assert(not scene.dispatch('{"type":"state","available":"yes"}'))
	assert(scene.dispatch('{"type":"state","available":false,"automatic":false,"reduced":true}'))
	assert(not original.pet.visible)
	assert(scene.dispatch('{"type":"surface","value":"courtyard"}'))
	assert(scene.rooms.courtyard.region.get_navigation_map() != original.region.get_navigation_map())
	assert(scene.dispatch('{"type":"surface","value":"home"}'))
	assert(scene.rooms.interior == original, "sheet/room navigation preserves instance")
	assert(scene.dispatch('{"type":"state","available":true,"automatic":false,"reduced":false}'))
	assert(original.pet.available and original.pet.state == "rest")
	# Frame anchors are the sole contact-point authority; each action uses a fixed scale.
	var pet = original.pet
	for activity in ["rest", "sleep", "eat", "read"]:
		pet._set_state(activity)
		var first_scale = pet.sprite.scale
		for frame in pet.sprite.sprite_frames.get_frame_count(pet.sprite.animation):
			pet.sprite.set_frame_and_progress(frame, 0)
			assert(pet.sprite.scale.is_equal_approx(first_scale), "no per-frame stretching")
	assert(pet.direct_presentation and not pet.automatic)
	var position = pet.position
	pet._physics_process(1000)
	assert(pet.position == position and not pet.seat_transition)
	scene.size = Vector2(430, 932)
	scene._fit()
	assert(original.scale.x == original.scale.y)
	assert(original.scale.x >= 430.0 / 390.0)
	scene._process(0.2)
	var anchors = JSON.parse_string(scene.take_events()).filter(func(e): return e.type == "pet_anchor")
	assert(anchors.size() == 1 and anchors[0].visible and anchors[0].surface == "interior")
	assert(anchors[0].width > 0 and anchors[0].height > 0, "anchor uses the transformed pet bounds")
	assert(scene.dispatch('{"type":"state","available":false,"automatic":false,"reduced":false}'))
	scene._process(0.2)
	anchors = JSON.parse_string(scene.take_events()).filter(func(e): return e.type == "pet_anchor")
	assert(anchors.size() == 1 and not anchors[0].visible, "absent pets never leave a floating bubble")
	assert(scene.dispatch('{"type":"surface","value":"courtyard"}'))
	scene._process(0.2)
	assert(JSON.parse_string(scene.take_events()).size() > 0)
	assert(scene.take_events() == "[]")
	# A personally generated baseline must also render in an empty room without an action.
	var cache := OS.get_temp_dir() + "/wanpet-content/bridge-" + str(Time.get_ticks_usec())
	assert(DirAccess.make_dir_recursive_absolute(cache) == OK)
	var image := Image.create_empty(64, 64, false, Image.FORMAT_RGBA8)
	image.fill(Color.TRANSPARENT)
	image.fill_rect(Rect2i(12, 10, 32, 40), Color.CORAL)
	var path := cache + "/identity.png"
	assert(image.save_png(path) == OK)
	var bytes := FileAccess.get_file_as_bytes(path)
	var art := {"manifestVersion":1,"appearanceVersionId":"507f1f77-a001-4aa2-8132-ab0000000001","contentVersionId":"507f1f77-a001-4aa2-8132-ab0000000011","frameCount":1,"canvas":{"width":64,"height":64},"anchor":{"x":0.5,"y":0.85},"renderer":{"type":"png_frames"},"playbackMode":"loop","frameDurationsMs":[1200],"artifacts":[{"sha256":FileAccess.get_sha256(path),"bytes":bytes.size()}]}
	assert(scene.dispatch(JSON.stringify({"type":"appearance","month":1,"manifest":art,"paths":[path]})))
	var house = scene.rooms.courtyard
	house.life.reset()
	assert(house.life.dynamic.visible and not house.pet.sprite.visible)
	var baby_scale: Vector2 = house.life.dynamic.scale
	art.appearanceVersionId = "507f1f77-a001-4aa2-8132-ab0000000002"
	art.contentVersionId = "507f1f77-a001-4aa2-8132-ab0000000012"
	assert(scene.dispatch(JSON.stringify({"type":"appearance","month":2,"manifest":art,"paths":[path]})))
	assert(house.life.dynamic.scale.x > baby_scale.x)
	assert(not scene.dispatch(JSON.stringify({"type":"appearance","month":1,"manifest":art,"paths":[path]})))
	DirAccess.remove_absolute(path)
	DirAccess.remove_absolute(cache)
	print("RN_BRIDGE: live home, scene reuse, separate navigation maps, 121-frame rest, fixed activity proportions without walking and full-screen fit passed")
	scene.queue_free()
	await process_frame
	await physics_frame
	quit()
