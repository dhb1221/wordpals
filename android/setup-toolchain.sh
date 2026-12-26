#!/usr/bin/env bash
# 一次性准备 Android 打包所需平台组件：
#   - command-line tools（Android 命令行工具）
#   - platform-tools
#   - platforms;android-34（提供 android.jar）
#   - 尝试安装 build-tools;34.0.0（当前 aarch64/proot 环境官方包可能无法运行，
#     失败不影响打包：build.sh 会自动使用静态 aarch64 aapt2/zipalign + Debian apksigner）
#
# 用法：
#   bash setup-toolchain.sh
#
# 安装位置默认 /root/android-sdk，可用 ANDROID_HOME 覆盖。
set -Eeuo pipefail

trap 'rc=$?; printf "\n[setup-toolchain.sh] 失败：退出码 %s（行 %s）\n" "$rc" "$LINENO" >&2' ERR

SDK_ROOT="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-/root/android-sdk}}"
CMDLINE_VERSION="${CMDLINE_VERSION:-11076708}"
CMDLINE_URL="https://dl.google.com/android/repository/commandlinetools-linux-${CMDLINE_VERSION}_latest.zip"
PLATFORM_PACKAGE="${PLATFORM_PACKAGE:-platforms;android-34}"
BUILD_TOOLS_PACKAGE="${BUILD_TOOLS_PACKAGE:-build-tools;34.0.0}"

# JDK 17（也可用 JAVA_HOME 覆盖）
if [ -z "${JAVA_HOME:-}" ] || [ ! -x "${JAVA_HOME:-}/bin/java" ]; then
    if [ -x "/usr/lib/jvm/java-17-openjdk-arm64/bin/java" ]; then
        JAVA_HOME="/usr/lib/jvm/java-17-openjdk-arm64"
    elif [ -x "/usr/lib/jvm/java-21-openjdk-arm64/bin/java" ]; then
        JAVA_HOME="/usr/lib/jvm/java-21-openjdk-arm64"
    fi
fi
if [ -n "${JAVA_HOME:-}" ]; then
    export JAVA_HOME
    if [ -x "$JAVA_HOME/bin/java" ]; then
        export PATH="$JAVA_HOME/bin:$PATH"
    fi
fi

for tool in java unzip curl; do
    if ! command -v "$tool" >/dev/null 2>&1; then
        echo "错误：缺少命令 $tool（需要 JDK、unzip、curl）。" >&2
        exit 1
    fi
done

mkdir -p "$SDK_ROOT"
SDKMGR="$SDK_ROOT/cmdline-tools/latest/bin/sdkmanager"

if [ ! -x "$SDKMGR" ]; then
    TMP_DIR="$(mktemp -d)"
    trap 'rm -rf "$TMP_DIR"' EXIT
    echo "==> 下载 Android command-line tools（版本 $CMDLINE_VERSION，约 150 MB）"
    echo "    $CMDLINE_URL"
    if ! curl -fL --retry 3 --retry-delay 2 --connect-timeout 20 \
        --max-time "${DOWNLOAD_TIMEOUT:-600}" -o "$TMP_DIR/cmdline-tools.zip" "$CMDLINE_URL"; then
        echo "错误：下载 command-line tools 失败。" >&2
        exit 1
    fi
    echo "==> 解压 command-line tools"
    unzip -q -o "$TMP_DIR/cmdline-tools.zip" -d "$TMP_DIR"
    if [ ! -x "$TMP_DIR/cmdline-tools/bin/sdkmanager" ]; then
        echo "错误：command-line tools 压缩包结构异常，未找到 cmdline-tools/bin/sdkmanager。" >&2
        ls -la "$TMP_DIR" >&2 || true
        exit 1
    fi
    rm -rf "$SDK_ROOT/cmdline-tools/latest"
    mkdir -p "$SDK_ROOT/cmdline-tools"
    mv "$TMP_DIR/cmdline-tools" "$SDK_ROOT/cmdline-tools/latest"
    rm -rf "$TMP_DIR"
    trap - EXIT
fi
chmod +x "$SDK_ROOT/cmdline-tools/latest/bin/"* 2>/dev/null || true
[ -x "$SDKMGR" ] || { echo "错误：sdkmanager 不可执行：$SDKMGR" >&2; exit 1; }

export ANDROID_HOME="$SDK_ROOT"
export ANDROID_SDK_ROOT="$SDK_ROOT"

echo "==> 接受 Android SDK 许可"
# yes 在 sdkmanager 退出后会收到 SIGPIPE；在 pipefail 下用 || true 避免误报失败。
yes | "$SDKMGR" --sdk_root="$SDK_ROOT" --licenses >/dev/null 2>&1 || true

echo "==> 安装 platform-tools 与 $PLATFORM_PACKAGE（约 70 MB）"
if ! "$SDKMGR" --sdk_root="$SDK_ROOT" "platform-tools" "$PLATFORM_PACKAGE"; then
    echo "错误：sdkmanager 安装 platform 组件失败。" >&2
    echo "      可尝试重新运行，或手动运行：" >&2
    echo "      yes | \"$SDKMGR\" --sdk_root=\"$SDK_ROOT\" --licenses" >&2
    echo "      \"$SDKMGR\" --sdk_root=\"$SDK_ROOT\" platform-tools \"$PLATFORM_PACKAGE\"" >&2
    exit 1
fi

echo "==> 尝试安装官方 $BUILD_TOOLS_PACKAGE"
if ! "$SDKMGR" --sdk_root="$SDK_ROOT" "$BUILD_TOOLS_PACKAGE"; then
    echo "警告：官方 $BUILD_TOOLS_PACKAGE 安装失败；继续，不影响 build.sh 使用静态 aarch64 工具。" >&2
fi

ANDROID_JAR="$SDK_ROOT/platforms/android-34/android.jar"
if [ ! -f "$ANDROID_JAR" ]; then
    echo "错误：安装完成但仍找不到 $ANDROID_JAR，请检查上面的 sdkmanager 输出。" >&2
    exit 1
fi

echo "==> 完成"
echo "ANDROID_HOME=$SDK_ROOT"
echo "android.jar=$ANDROID_JAR"
echo "sdkmanager=$SDKMGR"
if [ -x "$SDK_ROOT/build-tools/34.0.0/aapt2" ] && "$SDK_ROOT/build-tools/34.0.0/aapt2" version >/dev/null 2>&1; then
    echo "官方 build-tools;34.0.0：可用"
else
    echo "官方 build-tools;34.0.0：未安装或当前架构不可运行（build.sh 会自动回退到静态 aarch64 工具）"
fi
echo "下一步：bash \"$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/build.sh\""
