extends SceneTree
func _initialize() -> void: run.call_deferred()
func value_for(id: String, action: String, spot: String) -> Dictionary:
	return {"version":3,"revision":1,"needs":{"hunger":0.2,"fatigue":0.2,"stimulation":0.4,"alertness":0.1},"cushion":"shelter","serverNow":"2026-10-30T00:00:00Z","intent":{"id":id,"activity":action,"spot":spot,"surface":"interior","durationSeconds":30,"protocolVersion":3,"stage":"active","startedAt":"2026-10-30T00:00:00Z","usingAt":"2026-10-30T00:00:00Z"}}
func run() -> void:
	create_timer(30).timeout.connect(func(): push_error("cat presentation timed out"); quit(1))
	root.content_scale_size = Vector2i(390,844)
	root.size = Vector2i(390,844)
	var scene = load("res://scenes/rn_scene.tscn").instantiate()
	root.add_child(scene)
	await process_frame
	var room = scene.rooms.interior
	assert(room.pet.direct_presentation and not room.pet.automatic)
	var n := 0
	for action in ["sleep","eat","drink","toilet","read","watch","sniff","rest","approach","retreat"]:
		n += 1
		var spot: String = {"sleep":"shelter","eat":"food","drink":"water","toilet":"toilet","read":"reading","watch":"sunny","sniff":"sunny","rest":"shelter","approach":"nearby","retreat":"shelter"}[action]
		var value = value_for("00000000-0000-0000-0000-%012d" % n,action,spot)
		scene.take_events()
		assert(scene.dispatch(JSON.stringify({"type":"life","value":value})))
		assert(room.pet.state not in ["walk","rise","lie_down"])
		assert(not room.pet.seat_transition and not room.pet.queued_walk and not room.pet.pose_ghost.visible)
		var position = room.pet.position
		room.pet._physics_process(1000)
		assert(room.pet.position == position, "animation cannot move or complete authoritative activity")
		assert(room.pet.visible == (action != "toilet"))
		if action in ["eat","drink"]: assert((position + room.pet.contact_offset("eat")).distance_to(GameData.point(room.life.slot.contact)) < 1)
		assert(room.life.needs.hunger == 0.2)
		var frame = room.pet.sprite.frame
		assert(scene.dispatch(JSON.stringify({"type":"life","value":value})))
		assert(room.pet.sprite.frame == frame, "hold and repeated snapshots do not restart the pose")
		var events: Array = JSON.parse_string(scene.take_events())
		assert(not events.any(func(e): return e.get("event") in ["arrived","complete","started"]))
	var legacy = value_for("00000000-0000-0000-0000-000000000090","read","reading")
	legacy.intent.protocolVersion = 2
	legacy.intent.stage = "moving"
	scene.take_events()
	assert(scene.dispatch(JSON.stringify({"type":"life","value":legacy})))
	assert(room.pet.state == "read" and not room.pet.seat_transition)
	assert(not JSON.parse_string(scene.take_events()).any(func(e): return e.get("event") == "arrived"))
	room.navigation_ready = false
	legacy.intent.id = "00000000-0000-0000-0000-000000000091"
	assert(scene.dispatch(JSON.stringify({"type":"life","value":legacy})), "display does not wait for navigation")
	legacy.intent = null
	assert(scene.dispatch(JSON.stringify({"type":"life","value":legacy})))
	assert(room.life.intent.is_empty() and room.pet.state == "rest")
	scene.dispatch('{"type":"state","available":false,"automatic":true,"reduced":false}')
	assert(not room.pet.visible)
	print("CAT_LIFE_V3: ten direct activities, no movement/transitions, no business receipts, stable hold, privacy, legacy read-only compatibility passed")
	scene.queue_free()
	await process_frame
	await physics_frame
	quit()
