import XCTest

final class WanpetUITests: XCTestCase {
    private let app = XCUIApplication()
    private let password = "Fixture12345!"
    private let email = "xcode-\(UUID().uuidString.replacingOccurrences(of: "-", with: "").prefix(12).lowercased())@example.test"

    override func setUpWithError() throws {
        continueAfterFailure = false
        app.launchArguments = ["--wanpet-bundled-js"]
        try control("reset")
    }

    private func visible(_ element: XCUIElement, timeout: TimeInterval = 15) {
        if !element.waitForExistence(timeout: timeout) {
            let attachment = XCTAttachment(screenshot: app.screenshot())
            attachment.name = "Missing element"
            attachment.lifetime = .keepAlways
            add(attachment)
            XCTFail("Missing \(element)\n\(app.debugDescription)")
        }
    }

    private func tap(_ element: XCUIElement) {
        visible(element)
        for _ in 0..<5 where !element.isHittable {
            app.swipeUp()
        }
        XCTAssertTrue(element.isHittable, "Cannot tap \(element)")
        element.tap()
    }

    private func button(_ label: String) -> XCUIElement { app.buttons[label].firstMatch }

    private func button(startingWith label: String) -> XCUIElement {
        app.buttons.containing(NSPredicate(format: "label BEGINSWITH %@", label)).firstMatch
    }

    private func text(containing value: String) -> XCUIElement {
        app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", value)).firstMatch
    }

    private func field(_ label: String, text: String, secure: Bool = false) {
        let element = (secure ? app.secureTextFields[label] : app.textFields[label]).firstMatch
        tap(element)
        element.typeText(text)
        if !secure, element.value as? String != text {
            let entered = element.value as? String ?? ""
            element.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: entered.count))
            for character in text { element.typeText(String(character)) }
        }
        if !secure { XCTAssertEqual(element.value as? String, text) }
    }

    private func screenshot(_ name: String, activity: XCTActivity) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        activity.add(attachment)
    }

    private func control(_ action: String) throws {
        let env = ProcessInfo.processInfo.environment
        let base = try XCTUnwrap(env["WANPET_QA_CONTROL_URL"], "Start the test fixture with apps/mobile/test/xcode/run.sh")
        let key = try XCTUnwrap(env["WANPET_QA_KEY"], "The test runner needs the fixture control key")
        let url = try XCTUnwrap(URL(string: base + "/__qa/" + action))
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(key, forHTTPHeaderField: "x-wanpet-fixture")
        request.setValue(email, forHTTPHeaderField: "x-wanpet-account")

        let completion = expectation(description: "Fixture " + action)
        URLSession.shared.dataTask(with: request) { data, response, error in
            XCTAssertNil(error)
            XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200,
                           data.flatMap { String(data: $0, encoding: .utf8) } ?? "")
            completion.fulfill()
        }.resume()
        wait(for: [completion], timeout: 20)
    }

    private func signIn() throws {
        try control("prepare")
        app.launch()
        field("邮箱", text: email)
        field("密码", text: password, secure: true)
        tap(button("登录"))
        visible(button(startingWith: "成长手记，第"), timeout: 30)
    }

    func testNewOwnerPetJourneyAndOfflineRecovery() throws {
        let age = button(startingWith: "成长手记，第")

        XCTContext.runActivity(named: "Register and request a personalized pet") { activity in
            app.launch()
            tap(button("第一次来？去注册"))
            field("用户名", text: "CatTester")
            field("邮箱", text: email)
            field("密码", text: password, secure: true)
            tap(button("创建账号"))

            let description = app.textViews.containing(NSPredicate(format: "label BEGINSWITH %@", "幼宠描述")).firstMatch
            visible(description, timeout: 30)
            XCTAssertFalse(button("迎接我的幼宠").isEnabled)
            tap(description)
            description.typeText("Watercolor kitten with orange ears.")
            tap(app.staticTexts["你想遇见怎样的它？"].firstMatch)
            let birth = button("迎接我的幼宠")
            XCTAssertTrue(birth.isEnabled)
            screenshot("birth-form", activity: activity)
            tap(birth)
            visible(age, timeout: 60)
            XCTAssertFalse(app.staticTexts["小屋暂时无法打开，请重新启动应用。"].exists)
            screenshot("godot-home", activity: activity)
        }

        try XCTContext.runActivity(named: "Restore credentials and recover from offline launch") { activity in
            app.terminate()
            app.launch()
            visible(age, timeout: 30)
            XCTAssertFalse(app.textFields["邮箱"].exists)

            try control("offline")
            defer { try? control("online") }
            app.terminate()
            app.launch()
            let reconnect = button("重新连接")
            visible(reconnect, timeout: 30)
            visible(app.staticTexts["已保存的账号可以重新连接。"])
            screenshot("offline", activity: activity)
            try control("online")
            tap(reconnect)
            visible(age, timeout: 40)
        }

        try XCTContext.runActivity(named: "Inspect growth journal, care cooldown, and month-one photo") { activity in
            tap(age)
            visible(app.staticTexts["成长手记"])
            let tend = button("照护它")
            visible(tend)
            XCTAssertFalse(tend.isEnabled)
            try control("care-needed")
            app.terminate()
            app.launch()
            visible(age, timeout: 30)
            tap(age)
            visible(tend)
            XCTAssertTrue(tend.isEnabled)
            tap(tend)
            visible(app.staticTexts["照护已记下，身体状态已更新。"])
            let disabled = XCTNSPredicateExpectation(predicate: NSPredicate(format: "enabled == false"), object: tend)
            XCTAssertEqual(XCTWaiter.wait(for: [disabled], timeout: 15), .completed)
            let photo = button(startingWith: "看第 1 个月的照片")
            tap(photo)
            visible(app.images["第 1 个月的形象"])
            screenshot("first-month-photo", activity: activity)
            tap(button("收起照片"))
        }

        try XCTContext.runActivity(named: "Open a live event and retain its response") { activity in
            tap(button("查看生活事件"))
            visible(app.staticTexts["生活手记"])
            try control("event")
            let event = button(startingWith: "雷雨中的小窝")
            visible(event, timeout: 35)
            tap(event)
            tap(button("把软毯铺在窝里"))
            visible(app.staticTexts["它钻进软毯里打了个滚。"], timeout: 30)
            try control("event-stream")
            screenshot("event-response", activity: activity)
        }
    }

    func testTravelCollectionAndPasswordRotation() throws {
        let age = button(startingWith: "成长手记，第")
        try signIn()

        try XCTContext.runActivity(named: "Pack a bag, travel, claim a reward, and open the collection") { activity in
            tap(app.descendants(matching: .any).matching(identifier: "行囊").firstMatch)
            let depart = button("带好行囊，出发")
            visible(depart)
            XCTAssertFalse(depart.isEnabled)
            tap(app.descendants(matching: .any).matching(identifier: "旅行食物").firstMatch)
            tap(depart)
            visible(app.staticTexts["在路上，慢慢来"])
            XCTAssertFalse(button("打开带回的礼物").exists)
            try control("return")
            let claim = button("打开带回的礼物")
            visible(claim, timeout: 25)
            tap(claim)
            visible(app.staticTexts["它带着回忆回来了"])
            tap(button("翻开相册"))
            let card = app.buttons.containing(
                NSPredicate(format: "label MATCHES %@", "^打开(林间来信|溪边的午后|草地上的风)，.*$")
            ).firstMatch
            visible(card)
            screenshot("trip-collection", activity: activity)
        }

        XCTContext.runActivity(named: "Persist preferences and change account password") { activity in
            app.terminate()
            app.launch()
            visible(age, timeout: 30)
            tap(button("设置"))
            let reduced = app.switches["减少动态"].firstMatch
            visible(reduced)
            let initial = reduced.value as? String
            tap(reduced)
            let saved = reduced.value as? String
            XCTAssertNotEqual(saved, initial)
            app.terminate()
            app.launch()
            visible(age, timeout: 30)
            tap(button("设置"))
            visible(reduced)
            XCTAssertEqual(reduced.value as? String, saved)

            tap(button("管理账号"))
            tap(button("修改密码"))
            field("当前密码", text: password, secure: true)
            let newPassword = "NewFixture12345!"
            field("新密码", text: newPassword, secure: true)
            tap(button("确认修改"))
            visible(button("登录"), timeout: 30)
            field("邮箱", text: email)
            field("密码", text: password, secure: true)
            tap(button("登录"))
            visible(app.staticTexts["邮箱或密码不正确。"])
            field("密码", text: newPassword, secure: true)
            tap(button("登录"))
            visible(age, timeout: 30)
            screenshot("home-after-password-rotation", activity: activity)
        }
    }

    func testChatStreamAndMemorialArchive() throws {
        try signIn()
        try XCTContext.runActivity(named: "Send chat through the native stream") { activity in
            tap(button("聊天"))
            let composer = app.textViews.containing(NSPredicate(format: "label BEGINSWITH %@", "聊天消息")).firstMatch
            visible(composer)
            // UITextView's accessibility activation point can sit on its top edge.
            composer.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
            visible(app.keyboards.firstMatch, timeout: 4)
            composer.typeText("Shall we listen to the rain?")
            tap(button("发送"))
            visible(text(containing: "Shall we listen to the rain?"), timeout: 25)
            visible(text(containing: "我想靠着你坐一会儿。"), timeout: 35)
            try control("chat-stream")
            screenshot("streamed-chat", activity: activity)
        }

        try XCTContext.runActivity(named: "Open the memorial and read past conversations") { activity in
            try control("memorial")
            app.terminate()
            app.launch()
            visible(app.staticTexts["纪念册"], timeout: 35)
            XCTAssertFalse(button("照护它").exists)
            XCTAssertFalse(button("聊天").exists)
            screenshot("memorial", activity: activity)
            tap(button("读以前的对话"))
            visible(text(containing: "Shall we listen to the rain?"))
            visible(text(containing: "我想靠着你坐一会儿。"))
        }
    }
}

final class WanpetLiveYearObservation: XCTestCase {
    private struct Login: Decodable {
        let email: String
        let password: String
    }

    func testOpenLivePet() throws {
        guard let path = ProcessInfo.processInfo.environment["WANPET_YEAR_LOGIN_FILE"] else {
            throw XCTSkip("Set WANPET_YEAR_LOGIN_FILE to open a running year observation.")
        }
        let login = try JSONDecoder().decode(Login.self, from: Data(contentsOf: URL(fileURLWithPath: path)))
        let app = XCUIApplication()
        app.launchArguments = ["--wanpet-bundled-js"]
        continueAfterFailure = false
        app.launch()

        let home = app.buttons.containing(NSPredicate(format: "label BEGINSWITH %@", "成长手记，第")).firstMatch
        let email = app.textFields["邮箱"].firstMatch
        if email.waitForExistence(timeout: 20) {
            email.tap()
            email.typeText(login.email)
            if email.value as? String != login.email {
                let entered = email.value as? String ?? ""
                email.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: entered.count))
                for character in login.email { email.typeText(String(character)) }
            }
            XCTAssertTrue(email.value as? String == login.email, "Could not enter the observation account.")
            let password = app.secureTextFields["密码"].firstMatch
            password.tap()
            password.typeText(login.password)
            app.buttons["登录"].firstMatch.tap()
        }

        let birth = app.buttons["查看绘制进度"].firstMatch
        if birth.waitForExistence(timeout: 5) {
            let drawing = XCTAttachment(screenshot: app.screenshot())
            drawing.name = "Live birth in progress"
            drawing.lifetime = .keepAlways
            add(drawing)
        }
        XCTAssertTrue(home.waitForExistence(timeout: 600), "The live pet did not arrive in the home.")
        XCTAssertFalse(app.staticTexts["小屋暂时无法打开，请重新启动应用。"].exists)
        let pet = XCTAttachment(screenshot: app.screenshot())
        pet.name = "Live pet in the Godot home"
        pet.lifetime = .keepAlways
        add(pet)
    }
}
