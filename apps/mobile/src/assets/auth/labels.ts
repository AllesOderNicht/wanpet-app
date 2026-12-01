// Positions use pixels relative to each 602 × 1228 approved artboard.
export const authLabels = {
  login: {
    title: { source: require('./login-title.png'), x: 127, y: 414, width: 336, height: 80 },
    email: { source: require('./login-email.png'), x: 76, y: 568, width: 68, height: 35 },
    emailRule: { source: require('./login-email-rule.png'), x: 74, y: 633, width: 446, height: 7 },
    password: { source: require('./login-password.png'), x: 75, y: 693, width: 73, height: 36 },
    passwordRule: { source: require('./login-password-rule.png'), x: 74, y: 759, width: 449, height: 9 },
    switchLink: { source: require('./login-switch-link.png'), x: 161, y: 1046, width: 281, height: 50 },
    submit: { source: require('./login-submit.png'), x: 249, y: 926, width: 106, height: 49 },
    paper: { source: require('./login-paper.png'), x: 0, y: 0, width: 602, height: 1228 },
  },
  register: {
    title: { source: require('./register-title.png'), x: 136, y: 414, width: 338, height: 77 },
    email: { source: require('./register-email.png'), x: 73, y: 541, width: 67, height: 36 },
    emailRule: { source: require('./register-email-rule.png'), x: 72, y: 593, width: 464, height: 7 },
    username: { source: require('./register-username.png'), x: 73, y: 639, width: 98, height: 35 },
    usernameRule: { source: require('./register-username-rule.png'), x: 72, y: 693, width: 463, height: 6 },
    password: { source: require('./register-password.png'), x: 72, y: 738, width: 71, height: 36 },
    passwordRule: { source: require('./register-password-rule.png'), x: 72, y: 795, width: 466, height: 7 },
    switchLink: { source: require('./register-switch-link.png'), x: 161, y: 1046, width: 282, height: 50 },
    submit: { source: require('./register-submit.png'), x: 203, y: 926, width: 203, height: 51 },
    paper: { source: require('./register-paper.png'), x: 0, y: 0, width: 602, height: 1228 },
  },
} as const;
