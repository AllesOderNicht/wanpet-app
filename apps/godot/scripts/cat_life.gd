extends Node
# Read-only presentation: no arrival, resource consumption or business completion callbacks.
signal request(event: String, intent_id: Variant, target: Variant)
var room: Node2D
var pet: HomePet
var enabled := true
var reduced := false
var intent: Dictionary = {}
var slot: Dictionary = {}
var needs: Dictionary = {}
var cushion := "shelter"
var appearance := ""
var playback_mode := "loop"
var state_version := 0
var execution_version := 0
var dynamic := AnimatedSprite2D.new()
var dynamic_content := ""
var base_frames: SpriteFrames
var base_manifest: Dictionary = {}
var base_width := 80.0
var base_month := 0
const ACTIVITIES = ["sleep", "eat", "drink", "toilet", "read", "watch", "sniff", "rest", "approach", "retreat"]
const HINTS = {"sleep":"安稳地睡着", "eat":"慢慢吃几口", "drink":"喝一点清水", "toilet":"给它一点私密的时间", "read":"翻看一本小小的图画书", "watch":"安静地望向远处", "sniff":"仔细看看这里", "rest":"舒服地趴一会儿", "approach":"在你身边待着", "retreat":"独自安静一会儿"}

func attach(value: Node2D) -> void:
	room = value
	pet = room.pet
	pet.automatic = false
	pet.external_hold = true
	pet.direct_presentation = true
	if pet.pose_tween: pet.pose_tween.kill()
	pet.pose_ghost.visible = false
	pet.sprite.modulate.a = 1.0
	pet.add_child(dynamic)
	dynamic.visible = false
	dynamic.texture_filter = CanvasItem.TEXTURE_FILTER_LINEAR
	room.life = self

func set_options(_automatic: bool, reduce: bool) -> void:
	enabled = true
	reduced = reduce
	pet.automatic = false
	if dynamic.visible:
		if reduced: dynamic.pause()
		else: dynamic.play()

func reset() -> void:
	intent = {}
	if not base_frames:
		dynamic.visible = false
		dynamic_content = ""
	if pet:
		pet.visible = pet.available
		pet.sprite.visible = true
		pet.external_hold = true
		pet.queued_walk = false
		pet.after_arrival = {}
		pet.velocity = Vector2.ZERO
		pet._set_state("rest")
		_show_base()

func apply_snapshot(value: Dictionary) -> bool:
	if not value.get("needs") is Dictionary or not value.get("cushion") in ["sunny", "shelter"]: return false
	for key in ["hunger", "fatigue", "stimulation", "alertness"]:
		var amount = value.needs.get(key)
		if not (amount is float or amount is int) or not is_finite(float(amount)) or float(amount) < 0 or float(amount) > 1: return false
	var next = value.get("intent")
	if next != null and (not next is Dictionary or not next.get("activity") in ACTIVITIES or str(next.get("id", "")).length() != 36): return false
	playback_mode = str(value.get("playbackMode", "loop"))
	state_version = int(value.get("revision", 0))
	execution_version = int(value.get("executionStateVersion", state_version))
	appearance = str(value.get("appearanceVersionId", ""))
	needs = value.needs.duplicate()
	cushion = value.cushion
	if value.get("facilities") is Dictionary: room.show_facilities(value.facilities)
	if next == null:
		reset()
		return true
	var changed: bool = next.id != intent.get("id")
	intent = next.duplicate()
	# Old moving intentions are display-only. Never produce an arrived request.
	intent.stage = "completed" if next.get("stage") == "completed" else "active"
	if dynamic_content == str(intent.get("contentVersionId", "")) and dynamic.visible: return true
	if not changed and pet.sprite.visible:
		_hold_completed()
		return true
	dynamic.visible = false
	pet.sprite.visible = true
	_pose()
	_show_base()
	return true

func _pose() -> void:
	var activity: String = intent.get("activity", "rest")
	slot = room.life_slot(str(intent.get("spot", "shelter")))
	if slot.is_empty(): slot = {"position": room.definition.spawn, "facing": "front"}
	var destination := GameData.point(slot.position)
	if activity in ["eat", "drink"] and slot.has("contact"):
		destination = GameData.point(slot.contact) - pet.contact_offset("eat")
	pet.position = destination
	pet.velocity = Vector2.ZERO
	pet.queued_walk = false
	pet.after_arrival = {}
	pet.external_hold = true
	pet.visible = pet.available and activity != "toilet"
	pet.facing = slot.get("facing", "front")
	if activity == "sleep":
		room.move_prop("cat-bed", destination + GameData.point(room.definition.get("cushion_anchor_offset", [0, 0])))
	pet._set_state({"eat":"eat", "drink":"eat", "read":"read", "sleep":"sleep", "rest":"rest", "retreat":"rest", "toilet":"rest"}.get(activity, "idle"))
	_hold_completed()
	room.hint_changed.emit(HINTS.get(activity, "安静地陪着你"))

func _hold_completed() -> void:
	if intent.get("stage") == "completed" and playback_mode == "one_shot":
		pet.sprite.set_frame_and_progress(pet.sprite.sprite_frames.get_frame_count(pet.sprite.animation) - 1, 0)
		pet.sprite.pause()

func _show_base() -> void:
	if base_frames:
		_play_frames(base_frames, base_manifest, base_width)

func apply_appearance(manifest: Dictionary, paths: Array, month: int) -> bool:
	if month < 1 or month > 12 or manifest.get("manifestVersion") != 1:
		push_warning("Pet appearance rejected: month or manifest version")
		return false
	if month < base_month or str(manifest.get("appearanceVersionId", "")).length() != 36:
		push_warning("Pet appearance rejected: stale month or invalid version")
		return false
	if base_manifest.get("contentVersionId") == manifest.get("contentVersionId") and base_frames: return true
	var frames := _load_frames(manifest, paths)
	if not frames: return false
	base_frames = frames
	base_month = month
	base_manifest = manifest
	# Display units in the 390-wide home. The baby grows even within a stage.
	base_width = minf(118.0, 66.0 + float(month - 1) * 6.5)
	if dynamic_content != str(intent.get("contentVersionId", "")) or not dynamic.visible or appearance != str(manifest.appearanceVersionId):
		_show_base()
	return true

func apply_content(manifest: Dictionary, paths: Array) -> bool:
	if manifest.get("manifestVersion") != 1 or manifest.get("appearanceVersionId") != appearance or manifest.get("contentVersionId") != intent.get("contentVersionId"): return false
	if dynamic_content == manifest.get("contentVersionId") and dynamic.visible: return true
	var frames := _load_frames(manifest, paths)
	if not frames: return false
	_play_frames(frames, manifest, base_width if base_frames else 128.0)
	room.hint_changed.emit(str(manifest.get("label", "新的表达")))
	return true

func _load_frames(manifest: Dictionary, paths: Array) -> SpriteFrames:
	if manifest.get("renderer", {}).get("type") != "png_frames" or paths.size() != manifest.get("frameCount") or paths.size() < 1 or paths.size() > 120:
		push_warning("Pet frame list rejected: renderer or frame count")
		return null
	var frames := SpriteFrames.new()
	frames.remove_animation("default")
	frames.add_animation("content")
	frames.set_animation_speed("content", 1000.0)
	frames.set_animation_loop("content", manifest.get("playbackMode") == "loop")
	for i in paths.size():
		var path = paths[i]
		if not path is String or ".." in path or not ("/WanpetContent/" in path or "/wanpet-content/" in path):
			push_warning("Pet frame rejected: cache path at frame %d" % i)
			return null
		var bytes := FileAccess.get_file_as_bytes(path)
		if bytes.size() != manifest.artifacts[i].bytes or bytes.size() > 4194304:
			push_warning("Pet frame rejected: expected %s bytes, read %d at frame %d" % [str(manifest.artifacts[i].bytes), bytes.size(), i])
			return null
		var hash := HashingContext.new()
		hash.start(HashingContext.HASH_SHA256)
		hash.update(bytes)
		if hash.finish().hex_encode() != manifest.artifacts[i].sha256:
			push_warning("Pet frame rejected: hash at frame %d" % i)
			return null
		var image := Image.new()
		if image.load_png_from_buffer(bytes) != OK or image.get_width() != manifest.canvas.width or image.get_height() != manifest.canvas.height:
			push_warning("Pet frame rejected: PNG dimensions or decoding at frame %d" % i)
			return null
		frames.add_frame("content", ImageTexture.create_from_image(image), float(manifest.frameDurationsMs[i]))
	return frames

func _play_frames(frames: SpriteFrames, manifest: Dictionary, display_width: float) -> void:
	if dynamic.visible and dynamic_content == str(manifest.contentVersionId):
		pet.sprite.visible = false
		return
	dynamic.sprite_frames = frames
	dynamic.scale = Vector2.ONE * (display_width / float(manifest.canvas.width))
	dynamic.offset = Vector2(float(manifest.canvas.width) * (0.5 - float(manifest.anchor.x)), float(manifest.canvas.height) * (0.5 - float(manifest.anchor.y)))
	dynamic_content = manifest.contentVersionId
	pet.sprite.visible = false
	dynamic.visible = true
	dynamic.play("content")
	if reduced: dynamic.pause()

func touch() -> void:
	if not pet.available: return
	room.hint_changed.emit("轻轻陪着它，不打扰此刻的小日子")

func invite(_point: Vector2) -> void:
	if pet.available: request.emit("invite", null, "sunny")
