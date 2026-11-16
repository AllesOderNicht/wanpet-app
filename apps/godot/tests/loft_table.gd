extends SceneTree
func _initialize() -> void: run.call_deferred()
func run() -> void:
	create_timer(30).timeout.connect(func(): push_error("loft acceptance timed out"); quit(1))
	var scene = load("res://scenes/rn_scene.tscn").instantiate()
	root.add_child(scene)
	await process_frame
	var room = scene.rooms.interior
	assert(not room.definition.has("reading_pose"), "room cannot override appearance-owned poses")
	var pack: Dictionary = room.pet.pack.duplicate(true)
	assert(GameData.validate_pet(pack).is_empty())
	pack.clips.read.frames[0].duration = 0
	assert(not GameData.validate_pet(pack).is_empty())
	var value = {"revision":1,"needs":{"hunger":0.2,"fatigue":0.2,"stimulation":0.4,"alertness":0.1},"cushion":"shelter","intent":{"id":"00000000-0000-0000-0000-000000000001","activity":"read","spot":"reading","surface":"interior","durationSeconds":30,"protocolVersion":3,"stage":"active","startedAt":"2026-10-30T00:00:00Z","usingAt":"2026-10-30T00:00:00Z"}}
	assert(scene.dispatch(JSON.stringify({"type":"life","value":value})))
	assert(room.pet.state == "read" and room.pet.pose_front.visible and not room.pet.seat_transition)
	room.life.touch()
	assert(room.pet.state == "read")
	room.set_options(false,true)
	assert(room.pet.sprite.speed_scale == 0)
	value.intent.id = "00000000-0000-0000-0000-000000000002"
	value.intent.activity = "rest"
	value.intent.spot = "shelter"
	assert(scene.dispatch(JSON.stringify({"type":"life","value":value})))
	assert(room.pet.state == "rest" and not room.pet.pose_front.visible and not room.pet.pose_ghost.visible)
	print("LOFT_TABLE: appearance-owned reading, authored paw occlusion, direct placement and reduced motion passed")
	scene.queue_free()
	await process_frame
	await physics_frame
	quit()
