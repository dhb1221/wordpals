# 词汇豹豹 · Android WebView 外壳

可复用的安卓打包工程：把网页放进 `/sdcard/works/word-game/www`，运行 `bash build.sh`，即可生成可安装的 APK。

- 应用名：**词汇豹豹**
- 包名：`com.wordpals.app`
- minSdk：24（Android 7.0） / targetSdk：34
- 默认版本：versionCode 4 / versionName 1.2.1
- 入口：`file:///android_asset/www/index.html`
- 竖屏、全屏、纯原生 `android.app.Activity + WebView`，**不依赖 AndroidX，不使用 Gradle/AGP**。
- 打包流程：`aapt2 link` + `javac` + `D8` + `zipalign` + `apksigner`。

## APK 位置

| 产物 | 路径 | 说明 |
| --- | --- | --- |
| Debug APK | `/sdcard/works/word-game/android/out/wordpals-debug.apk` | `android:debuggable=true`，开启 WebView 远程调试；使用自动生成的 debug 密钥签名 |
| Release APK | `/sdcard/works/word-game/android/out/wordpals-release.apk` | 非 debuggable；使用自动生成的 release 密钥签名 |
| 校验记录 | `/sdcard/works/word-game/android/out/verification.txt` | 每次构建写入（覆盖上次）`apksigner verify` 与 `aapt2 dump badging` 输出 |

两个 APK 使用不同签名，不能互相覆盖安装；切换前先卸载旧版（会清掉应用数据）。首次安装可用 `adb install -r out/wordpals-debug.apk`（本工程不负责安装）。

## 目录结构

```
/sdcard/works/word-game/
├── www/                              # 真实网页目录（你提供；整个目录会打包）
└── android/
    ├── build.sh                      # 一键打包
    ├── setup-toolchain.sh            # 首次安装 Android SDK 组件
    ├── README.md
    ├── www_placeholder/index.html    # 占位页（www 不存在时使用）
    ├── app/src/main/
    │   ├── AndroidManifest.xml
    │   ├── java/com/wordpals/app/MainActivity.java
    │   ├── res/values/strings.xml    # 应用名
    │   ├── res/values/styles.xml
    │   ├── res/drawable/ic_launcher.xml
    │   └── assets/www/               # 构建时自动同步，勿手改
    ├── keys/                         # 自动生成的签名密钥与密码文件（勿外传）
    ├── out/                          # 最终 APK 与校验记录
    └── build/                        # 中间产物，每次构建前清空
```

## 工具链

### 本机环境

| 组件 | 路径 / 版本 |
| --- | --- |
| JDK | `/usr/lib/jvm/java-17-openjdk-arm64`（`java`/`javac`/`jar`/`keytool`；构建脚本自动加入 PATH，已设置 `JAVA_HOME` 时优先沿用） |
| 备用 JDK | `/usr/lib/jvm/java-21-openjdk-arm64`（仅 JRE；无 javac 时脚本会选 JDK 17） |
| Android SDK | `/root/android-sdk`（可由 `ANDROID_HOME` 覆盖） |
| sdkmanager | `/root/android-sdk/cmdline-tools/latest/bin/sdkmanager` |
| 平台包 | `/root/android-sdk/platforms/android-34/android.jar` |
| platform-tools | `/root/android-sdk/platform-tools/`（adb 等） |
| Gradle / AGP | **未使用**，无需 wrapper、无需联网运行时 |
| 静态构建工具缓存 | `~/.cache/wordpals-android/sdk-tools/`（aapt2/zipalign 等） |
| R8/D8 | `~/.cache/wordpals-android/r8-8.7.18.jar` |
| apksigner | 官方 build-tools 包装脚本，或系统自带的 `/usr/lib/android-sdk/build-tools/debian/apksigner`（Debian 的 arm64 包，依赖 java 在 PATH 上） |
| 系统 aapt2/zipalign | `/usr/lib/android-sdk/build-tools/debian/`（版本较旧，只作最后兜底） |

这是手机上的 aarch64 + proot 环境：Google 官方 `build-tools` 的 Linux 二进制通常是 x86_64，不能直接运行。因此 `build.sh` 的工具选择顺序是：

1. **aapt2**：`$ANDROID_HOME/build-tools/34.0.0/aapt2`（若存在且 `aapt2 version` 能运行）→ 静态 aarch64 工具包中的 aapt2（首次自动下载）→ Debian 自带 aapt2（旧版，仅兜底）。
2. **zipalign**：官方 build-tools → 静态工具包 → Debian 自带。
3. **apksigner**：官方 build-tools → 静态工具包 → Debian 自带包装脚本。
4. **D8**：Google Maven 的 R8 `8.7.18` jar（首次自动下载；用 `java -cp r8.jar com.android.tools.r8.D8` 调用）。
5. **javac / jar / keytool**：来自 JDK 17。

首次构建如缺少静态工具或 R8 会联网下载（来源：`github.com/lzhiyong/android-sdk-tools` 的 release 37.0.0 与 Google Maven），之后离线可用。静态工具包下载后会校验 SHA-256（`f6a4783f86e4edb164df6e5444681f817039f5a75f626299e55904e82795e234`）。

### 首次准备（若还没有 SDK）

```bash
cd /sdcard/works/word-game/android
bash setup-toolchain.sh
```

该脚本会：

- 下载 `commandlinetools-linux-11076708_latest.zip` 并解压到 `/root/android-sdk/cmdline-tools/latest`
- 接受 SDK 许可
- 安装 `platform-tools` 与 `platforms;android-34`
- 尝试安装 `build-tools;34.0.0`（该架构上若失败只警告，不影响打包）

也可以手动执行：

```bash
export ANDROID_HOME=/root/android-sdk
# 下载 https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip
# 解压后把其中的 cmdline-tools 目录放到 $ANDROID_HOME/cmdline-tools/latest
yes | "$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" --licenses --sdk_root="$ANDROID_HOME"
"$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" --sdk_root="$ANDROID_HOME" \
    "platform-tools" "platforms;android-34" "build-tools;34.0.0"
```

`build.sh` 的默认 `ANDROID_HOME` 是 `/root/android-sdk`；如果 SDK 装在别处，请先 `export ANDROID_HOME=/你的路径`，或 `export ANDROID_JAR=/路径/android.jar` 直接指定平台包。

### 环境变量

| 变量 | 默认值 | 作用 |
| --- | --- | --- |
| `ANDROID_HOME` | `/root/android-sdk` | Android SDK 根目录（也兼容 `ANDROID_SDK_ROOT`） |
| `ANDROID_JAR` | `$ANDROID_HOME/platforms/android-34/android.jar` | 直接指定 `android.jar` |
| `ANDROID_PLATFORM` | `android-34` | 拼接默认 `ANDROID_JAR` 的目录名 |
| `BUILD_TOOLS_VERSION` | `34.0.0` | 优先查找的官方 build-tools 版本 |
| `WWW_DIR` | `/sdcard/works/word-game/www` | 网页源目录 |
| `WORDPALS_TOOLS_DIR` | `~/.cache/wordpals-android` | R8 / 静态工具缓存目录 |
| `WORDPALS_KEYS_DIR` | `./keys` | 签名密钥目录 |
| `VERSION_CODE` | `3` | 覆盖 APK 的 versionCode |
| `VERSION_NAME` | `1.2.1` | 覆盖 APK 的 versionName |
| `R8_VERSION` | `8.7.18` | R8 版本（仅下载时有效） |
| `R8_JAR` | 空 | 使用已有的 R8 jar，跳过下载 |
| `ANDROID_SDK_TOOLS_ZIP` | 空 | 使用已有的静态 aarch64 工具 zip，跳过下载 |
| `STATIC_TOOLS_URL` | Lzhiyong release 37.0.0 URL | 静态工具下载地址 |
| `STATIC_TOOLS_SHA256` | 见上 | 静态工具包 SHA-256 |
| `SKIP_STATIC_TOOLS_HASH_CHECK` | `0` | 设为 `1` 跳过静态工具包哈希校验（确认文件可信时） |
| `DOWNLOAD_TIMEOUT` | `300` | curl 单次下载超时秒数 |

## 重新打包

```bash
cd /sdcard/works/word-game/android

# 同时构建 debug 和 release
bash build.sh

# 只构建 debug（例如只装了调试版本时）
bash build.sh --skip-release

# 只构建 release
bash build.sh --release-only

# 改版本号（两个 APK 的 versionCode/versionName 都会变）
VERSION_CODE=2 VERSION_NAME=1.0.1 bash build.sh
```

建议先 `chmod +x build.sh`（或始终用 `bash build.sh`，不依赖执行位）。

`build.sh` 的流程：

1. 清空并同步网页：
   - 若 `/sdcard/works/word-game/www` 存在且含 `index.html`，把整个目录（含隐藏文件）复制到 `app/src/main/assets/www`；若存在但缺 `index.html` 则报错退出。
   - 若 `www` 不存在，则使用 `www_placeholder/index.html`，并打印“占位页”提示。
2. `aapt2 compile` 编译 `res/`。
3. `aapt2 link` 生成包含清单、`assets/www`、`res` 的资源 APK（debug 变体加 `--debug-mode`）。
4. 生成 `R.java`，`javac -source 8 -target 8 -bootclasspath android.jar` 编译 Java。
5. `D8 --min-api 24` 生成 `classes.dex`。
6. `jar ufM` 把 `classes.dex` 加入 APK，`zipalign -f 4` 对齐。
7. 用 `keys/{debug,release}.p12` 签名（v1+v2+v3），`apksigner verify --verbose --print-certs` 校验。
8. 把最终 APK 放到 `out/`，打印路径、大小、SHA-256、签名/ badging 摘要；详细输出写入 `out/verification.txt`（每次构建覆盖）。

脚本失败时会打印失败行号和退出码。注意：`set -euo pipefail` 下，任何一步失败都会中止，不会留下半成品 APK（`out/wordpals-*.apk` 为上一次成功构建的结果，必要时看时间戳）。

## 网页目录与占位页

- 真实网页放在 `/sdcard/works/word-game/www/`，入口必须是 `/sdcard/works/word-game/www/index.html`。
- 每次构建都会**整体覆盖** `app/src/main/assets/www`，请不要直接编辑这个目录。
- `/sdcard/works/word-game/android/www_placeholder/index.html` 是占位自检页（显示 AndroidTTS 桥状态、localStorage 状态，可点击试听 “Hello, word pals!”）。
- 未创建 `www` 时，构建会使用占位页；一旦 `www/index.html` 存在，下一次 `bash build.sh` 就会用真实网页替换它（`www` 目录一旦存在但缺少 `index.html`，构建会直接报错）。
- 页面加载的是本地 `file://` 资源，内部引用请全部用**相对路径**（如 `./style.css`、`./img/a.png`），不要写 `/style.css` 或服务器绝对路径。

## 应用行为与网页对接

### Activity / WebView

- 竖屏锁定（`android:screenOrientation="portrait"`）、全屏沉浸（隐藏状态栏/导航栏，刘海区域可绘制）、屏幕常亮。
- 旋转/键盘等配置变化不重建 Activity（`configChanges` 已覆盖）。
- 入口固定为 `file:///android_asset/www/index.html`，WebView 设置：
  - JavaScript、DOM Storage（`localStorage`/`sessionStorage`）开启
  - `allowFileAccess`、`allowFileAccessFromFileURLs`、`allowUniversalAccessFromFileURLs` 开启（同一 `file://` 源内的本地资源、XHR 可用）
  - `allowContentAccess` 关闭；缩放关闭；使用 wide viewport；媒体可自动播放（无需用户手势）
  - **debug APK** 才开启 `WebView.setWebContentsDebuggingEnabled(true)`；release 关闭
- 点击 `http://` / `https://` 链接时用系统浏览器打开，不打断游戏；其他未知 scheme 忽略。
- 无存储/电话等权限；Manifest 仅保留 `INTERNET`（为以后同步预留）。`usesCleartextTraffic=false`，即明文 HTTP 被系统拦截，HTTPS 可用（网页直接加载远程内容仍建议后续再评估）。`file://` 本地加载不依赖网络权限。
- 屏幕为全屏/刘海屏，页面建议：

```html
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, user-scalable=no">
```

并用 `env(safe-area-inset-top/right/bottom/left)` 留出安全区；占位页可作参考。

### 返回键

- 原生已处理，网页**无需**桥接 `WPBack` 之类的方法：
  - `webView.canGoBack()` 为真 → `webView.goBack()`；
  - 否则 → 退出 Activity。
- 若游戏内用 `history.pushState()`/`hash` 表示关卡或页面，按返回键会触发 `popstate`/`hashchange` 返回上一个状态，不会销毁页面。
- 如果只是靠 JS 变量切换界面（没有浏览历史），返回键会直接退出。这类单页游戏建议：
  - 提供一个显式的“返回/主页”按钮；或
  - 使用 `history.pushState` 记录内部页面，监听 `popstate` 恢复状态；
  - 必要时在 `beforeunload`/`pagehide` 里把进度写入 `localStorage`。
- 滤镜/多 HTML 页面时，退回到上一页可能重新加载页面；关键进度请存 localStorage。

### 语音桥：`window.AndroidTTS`

由 `MainActivity` 注入，方法定义在 `MainActivity.TtsBridge`：

```js
// 朗读英文文本（Locale.US）；新调用会打断上一次朗读
window.AndroidTTS.speak(text);

// 停止当前朗读
window.AndroidTTS.stop();

// 当前是否已完成 TTS 初始化（boolean）。false 表示还在初始化或引擎不可用
window.AndroidTTS.isReady();
```

建议网页这样封装（先判断桥是否存在，出错不影响游戏）：

```js
function speakEnglish(text) {
  if (window.AndroidTTS && typeof window.AndroidTTS.speak === 'function') {
    try {
      window.AndroidTTS.speak(String(text));
      return true;
    } catch (e) {
      // 忽略，降级到其它方式
    }
  }
  // 可选兜底：浏览器 speechSynthesis（WebView 通常不可用，不要依赖）
  if (window.speechSynthesis) {
    try {
      var u = new SpeechSynthesisUtterance(String(text));
      u.lang = 'en-US';
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(u);
      return true;
    } catch (e2) {}
  }
  return false;
}
```

细节：

- TTS 引擎是**异步绑定**的，首次 `speak()` 时会触发初始化；在初始化完成前调用会记住最后一次文本，就绪后朗读。初始化失败（设备没有 TTS 引擎等）时静默禁用，后续调用直接忽略，JS 侧不会收到异常；`isReady()` 会一直为 `false`。
- 文本为空或超过 4000 字符会被忽略/截断；`\u0000` 会被替换为空格。
- 系统语言设为 `Locale.US`；若缺 US 数据则退回 `Locale.ENGLISH`。英文语音包由手机系统 TTS 提供，部分引擎/语音需要联网下载，本游戏无法保证每台设备都有离线英文语音。
- 应用进入后台/息屏（`onPause`）会停止朗读；回到前台恢复正常。
- Android 11+ 已在 Manifest 的 `<queries>` 中声明 `android.intent.action.TTS_SERVICE`，以便发现 TTS 引擎。
- 桥方法在 WebView 的 JavaBridge 线程调用，内部会切到主线程操作 TTS，无需网页额外处理线程。

### 数据与本地文件

- `localStorage` 数据由 WebView 保存，正常重启应用仍在；清除应用数据或卸载会丢失。
- 页面与资源都在 APK 内，不需要外部存储权限；应用内界面无法直接用 `file://` 访问 `/sdcard` 下的真实网页文件。
- 建议把存档键加前缀（如 `wordpals_v1_`）并做版本化，便于后续迁移。
- 不建议在 `file://` 页面使用 ES Module（`<script type="module">`）、`fetch`/XHR 读取本地文件或 Web Worker 加载本地脚本；Chromium 对这些有严格限制，可能报 CORS 错误。最稳妥的是：单 HTML、传统 `<script>` 标签或内联脚本、图片/CSS 用相对路径。占位页即采用内联脚本。
- 页面运行依赖系统 WebView 版本（Android System WebView）；太老的系统 WebView 可能不支持较新的 JS/CSS 特性。

## 签名密钥与版本

- 首次构建会自动生成并复用：
  - `keys/debug.p12`（alias `androiddebugkey`，用于 debug APK）
  - `keys/release.p12`（alias `wordpals-release`，用于 release APK）
  - 对应密码明文保存在 `keys/*.pass`，生成时为随机值，权限尽量设为 600。
- 请备份 `keys/`：以后覆盖安装升级 release APK 必须使用同一 release 密钥；密钥丢失后只能卸载重装。
- 不要外传 `keys/`（尤其 `*.pass`）与 `out/` 中的签名产物。`/sdcard` 的权限位未必受文件系统支持，请自行保管设备。
- 版本号默认在 `app/src/main/AndroidManifest.xml` 中为 `versionCode=4`/`versionName=1.2.1`；`build.sh` 支持用环境变量 `VERSION_CODE`/`VERSION_NAME` 覆盖并写入 APK。
- Release 变体只去掉 `debuggable`，**没有**做代码混淆/资源压缩（未使用 R8 完整模式）；APK 体积本身很小（WebView 外壳只有几十 KB，主要取决于网页资源）。

## 常见问题排查

- **`找不到 Android 平台 jar`**：先运行 `bash setup-toolchain.sh`，或 `export ANDROID_HOME=...` / `export ANDROID_JAR=...`。
- **`没有可用的 aapt2` / 静态工具下载失败**：确认网络能访问 GitHub；可手动下载 `android-sdk-tools-static-aarch64.zip` 后 `export ANDROID_SDK_TOOLS_ZIP=/路径/zip`；如果它仍无法运行，再安装官方 `build-tools` 或使用 Debian 自带旧版（脚本自动兜底）。
- **静态工具 SHA-256 不匹配**：确认来源可信后 `SKIP_STATIC_TOOLS_HASH_CHECK=1 bash build.sh`，或设置正确的 `STATIC_TOOLS_SHA256`。
- **R8 下载失败**：可提前下载 `r8-8.7.18.jar` 并用 `R8_JAR=/路径/r8-8.7.18.jar bash build.sh`。
- **`apksigner` 报找不到 java**：确保 JDK 的 `bin` 在 PATH 上（脚本会自动加 JDK 17；如你自定义 `JAVA_HOME`，它需带 `javac`）。
- **`www 目录存在但缺少 index.html`**：补上入口文件，或临时重命名 `www` 以使用占位页构建。
- **签名验证**：`out/verification.txt` 中有 `apksigner verify`、`aapt2 dump badging` 输出；也可手动执行：
  ```bash
  "$APKSIGNER" verify --verbose --print-certs out/wordpals-debug.apk
  "$AAPT2" dump badging out/wordpals-debug.apk
  ```
  其中 `$APKSIGNER`/`$AAPT2` 的实际路径见 `build.sh` 的构建日志开头。

## 已验证结果

构建成功后可参考 `out/verification.txt`。期望的关键字段：

- `package: name='com.wordpals.app' versionCode='4' versionName='1.2.1'`
- `sdkVersion:'24'`，`targetSdkVersion:'34'`
- `application-label:'词汇豹豹'`
- `launchable-activity: name='com.wordpals.app.MainActivity'`
- `Verifies`，且 v1 / v2 / v3 签名校验为 `true`
- debug APK 额外包含 `application-debuggable`
