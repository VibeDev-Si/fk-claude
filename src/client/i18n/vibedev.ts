// Strings for FK Claude on the VibeDev account: the installation of its own Claude Code
// (src/client/claude-install.tsx) and what replaces the texts about a Claude login.

/** English. */
export const en = {
  "vibedev.installTitle": "Install Claude Code",
  "vibedev.installWhy":
    "FK Claude needs its own copy of Claude Code to run. Only FK Claude uses it: a Claude Code you installed yourself is not touched.",
  "vibedev.installSize": "About {mb} MB to download, about 340 MB on disk.",
  "vibedev.install": "Install",
  "vibedev.later": "Later",
  "vibedev.retry": "Try again",
  "vibedev.downloading": "Downloading {received} of {total} MB",
  "vibedev.unpacking": "Installing…",
  "vibedev.keepsGoing": "You can close this window. The download goes on.",
  "vibedev.installed": "Claude Code is installed. You can send messages now.",
  "vibedev.installProgress": "Claude Code installation",
  "vibedev.lineMissing": "FK Claude cannot answer yet: its Claude Code is not installed.",
  "vibedev.notInstalled": "Claude Code not installed",
  "vibedev.brokenNote":
    "FK Claude's Claude Code is on this computer but cannot start ({detail}). A virus scanner may be holding it back.",
  "vibedev.signedOut": "not signed in to VibeDev",
  "vibedev.signedOutHelp": "not signed in to VibeDev · Sign in to your VibeDev account first",
  "vibedev.settingsDesc":
    "The Claude Code settings of FK Claude alone: hooks, permissions, model, env. A Claude Code you installed yourself has its own and does not read these.",
  "vibedev.settingsFile": "FK Claude's settings.json",
} as const;

/** Chinese, one per English key. */
export const zh = {
  "vibedev.installTitle": "安装 Claude Code",
  "vibedev.installWhy":
    "FK Claude 需要一份单独的 Claude Code 才能运行。它只给 FK Claude 用，不会影响你自己装的 Claude Code。",
  "vibedev.installSize": "需要下载约 {mb} MB，安装后占用约 340 MB。",
  "vibedev.install": "安装",
  "vibedev.later": "以后再说",
  "vibedev.retry": "重试",
  "vibedev.downloading": "正在下载 {received} / {total} MB",
  "vibedev.unpacking": "正在安装…",
  "vibedev.keepsGoing": "可以先关掉这个窗口，下载会继续。",
  "vibedev.installed": "Claude Code 已经装好，可以发送消息了。",
  "vibedev.installProgress": "Claude Code 安装进度",
  "vibedev.lineMissing": "FK Claude 暂时不能回答：它的 Claude Code 还没有安装。",
  "vibedev.notInstalled": "Claude Code 未安装",
  "vibedev.brokenNote":
    "FK Claude 的 Claude Code 已经在这台电脑上，但启动不了（{detail}）。可能是被杀毒软件拦住了。",
  "vibedev.signedOut": "未登录 VibeDev",
  "vibedev.signedOutHelp": "未登录 VibeDev · 请先登录你的 VibeDev 账号",
  "vibedev.settingsDesc":
    "FK Claude 自己用的 Claude Code 设置：hooks、permissions、model、env。你自己装的 Claude Code 有它自己的设置，不会读这一份。",
  "vibedev.settingsFile": "FK Claude 的 settings.json",
} satisfies Record<keyof typeof en, string>;
