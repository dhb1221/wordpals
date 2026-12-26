#!/usr/bin/env bash
# 词汇豹豹 Android 外壳一键打包脚本（aapt2 + javac + D8 + zipalign + apksigner）。
#
# 用法：
#   bash build.sh                 # 同时构建 debug 和 release APK
#   bash build.sh --skip-release  # 只构建 debug
#   bash build.sh --release-only  # 只构建 release
#
# 依赖：JDK 17+（java / javac / jar / keytool）、unzip、以及 Android 平台 android.jar。
# 官方 build-tools 不可用时，脚本会自动下载静态 aarch64 构建工具和 R8/D8；详见 README.md。
set -Eeuo pipefail

trap 'rc=$?; printf "\n[build.sh] 失败：退出码 %s（行 %s）\n" "$rc" "$LINENO" >&2' ERR

usage() {
    cat <<'EOF'
用法: bash build.sh [选项]

选项:
  --skip-release    只构建 debug APK
  --release-only    只构建 release APK
  -h, --help        显示本帮助

常用环境变量（均可不设）:
  ANDROID_HOME              Android SDK 根目录（默认 /root/android-sdk）
  ANDROID_JAR               直接指定 android.jar（默认 $ANDROID_HOME/platforms/android-34/android.jar）
  WWW_DIR                   网页目录（默认 <项目根>/www，即 /sdcard/works/word-game/www）
  WORDPALS_TOOLS_DIR        工具缓存目录（默认 ~/.cache/wordpals-android）
  WORDPALS_KEYS_DIR         签名密钥目录（默认 ./keys）
  R8_VERSION                R8/D8 版本（默认 8.7.18）
  R8_JAR                    使用现成的 R8 jar，跳过下载
  ANDROID_SDK_TOOLS_ZIP     使用现成的静态 aarch64 构建工具 zip，跳过下载
  VERSION_CODE / VERSION_NAME  覆盖版本号（默认 4 / 1.2.1）

示例:
  bash build.sh
  VERSION_CODE=2 VERSION_NAME=1.0.1 bash build.sh --skip-release
EOF
}

BUILD_DEBUG=1
BUILD_RELEASE=1
for arg in "$@"; do
    case "$arg" in
        --skip-release) BUILD_RELEASE=0 ;;
        --release-only) BUILD_DEBUG=0 ;;
        -h|--help) usage; exit 0 ;;
        *) echo "未知参数：$arg" >&2; usage >&2; exit 2 ;;
    esac
done
if [ "$BUILD_DEBUG" = 0 ] && [ "$BUILD_RELEASE" = 0 ]; then
    echo "没有可构建的变体。" >&2
    exit 2
fi

# ---------------------------------------------------------------------------
# 路径与基本环境
# ---------------------------------------------------------------------------
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
APP_DIR="$SCRIPT_DIR/app"
MAIN_DIR="$APP_DIR/src/main"
WWW_SRC="${WWW_DIR:-$ROOT_DIR/www}"
WWW_DST="$MAIN_DIR/assets/www"
PLACEHOLDER_DIR="$SCRIPT_DIR/www_placeholder"
BUILD_DIR="$SCRIPT_DIR/build"
OUT_DIR="$SCRIPT_DIR/out"
KEYS_DIR="${WORDPALS_KEYS_DIR:-$SCRIPT_DIR/keys}"
TOOLS_DIR="${WORDPALS_TOOLS_DIR:-${HOME:-/root}/.cache/wordpals-android}"

ANDROID_HOME="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-/root/android-sdk}}"
export ANDROID_HOME
export ANDROID_SDK_ROOT="$ANDROID_HOME"

BUILD_TOOLS_VERSION="${BUILD_TOOLS_VERSION:-34.0.0}"
ANDROID_PLATFORM="${ANDROID_PLATFORM:-android-34}"
ANDROID_JAR="${ANDROID_JAR:-$ANDROID_HOME/platforms/$ANDROID_PLATFORM/android.jar}"
VERSION_CODE="${VERSION_CODE:-4}"
VERSION_NAME="${VERSION_NAME:-1.2.1}"
R8_VERSION="${R8_VERSION:-8.7.18}"
R8_JAR="${R8_JAR:-}"
DOWNLOAD_TIMEOUT="${DOWNLOAD_TIMEOUT:-300}"

STATIC_TOOLS_URL="${STATIC_TOOLS_URL:-https://github.com/lzhiyong/android-sdk-tools/releases/download/37.0.0/android-sdk-tools-static-aarch64.zip}"
STATIC_TOOLS_SHA256="${STATIC_TOOLS_SHA256:-f6a4783f86e4edb164df6e5444681f817039f5a75f626299e55904e82795e234}"
STATIC_TOOLS_DIR=""
DEBIAN_BT_DIR="/usr/lib/android-sdk/build-tools/debian"

# 找 JDK：优先沿用外部 JAVA_HOME，否则使用本机已装的 OpenJDK 17/21 JDK。
if [ -z "${JAVA_HOME:-}" ] || [ ! -x "${JAVA_HOME:-}/bin/javac" ]; then
    if [ -x "/usr/lib/jvm/java-17-openjdk-arm64/bin/javac" ]; then
        JAVA_HOME="/usr/lib/jvm/java-17-openjdk-arm64"
    elif [ -x "/usr/lib/jvm/java-21-openjdk-arm64/bin/javac" ]; then
        JAVA_HOME="/usr/lib/jvm/java-21-openjdk-arm64"
    fi
fi
if [ -n "${JAVA_HOME:-}" ]; then
    export JAVA_HOME
    if [ -x "$JAVA_HOME/bin/java" ]; then
        export PATH="$JAVA_HOME/bin:$PATH"
    fi
fi

# ---------------------------------------------------------------------------
# 通用函数
# ---------------------------------------------------------------------------
fail() {
    echo "错误：$*" >&2
    exit 1
}

download_file() { # url dest
    local url="$1" dest="$2" tmp="$2.part"
    rm -f "$tmp"
    if command -v curl >/dev/null 2>&1; then
        if ! curl -fsSL --retry 3 --retry-delay 2 --connect-timeout 20 \
            --max-time "$DOWNLOAD_TIMEOUT" -o "$tmp" "$url"; then
            rm -f "$tmp"
            return 1
        fi
    elif command -v wget >/dev/null 2>&1; then
        if ! wget -q -T 30 -t 3 -O "$tmp" "$url"; then
            rm -f "$tmp"
            return 1
        fi
    else
        echo "下载失败：系统里没有 curl 或 wget（$url）" >&2
        return 1
    fi
    if [ ! -s "$tmp" ]; then
        rm -f "$tmp"
        return 1
    fi
    mv -f "$tmp" "$dest"
}

# 下载/解压静态 aarch64 构建工具（含 aapt2、zipalign 等）到 TOOLS_DIR/sdk-tools。
ensure_static_tools() {
    local root="$TOOLS_DIR/sdk-tools"
    local aapt2="" zip=""
    local actual=""

    if [ -d "$root" ]; then
        aapt2="$(find "$root" -type f -path '*/build-tools/aapt2' 2>/dev/null | head -n 1 || true)"
    fi
    if [ -n "$aapt2" ]; then
        chmod +x "$aapt2" 2>/dev/null || true
    fi

    if [ -n "$aapt2" ] && [ -x "$aapt2" ] && "$aapt2" version >/dev/null 2>&1; then
        STATIC_TOOLS_DIR="$(dirname "$(dirname "$aapt2")")"
        chmod +x "$STATIC_TOOLS_DIR/build-tools/"* 2>/dev/null || true
        return 0
    fi

    if [ "$(uname -m)" != "aarch64" ]; then
        echo "当前架构 $(uname -m) 不能使用 aarch64 静态工具包。" >&2
        return 1
    fi

    zip="$TOOLS_DIR/android-sdk-tools-static-aarch64.zip"
    if [ ! -s "$zip" ]; then
        if [ -n "${ANDROID_SDK_TOOLS_ZIP:-}" ] && [ -f "$ANDROID_SDK_TOOLS_ZIP" ]; then
            cp -f "$ANDROID_SDK_TOOLS_ZIP" "$zip" || return 1
        else
            echo "下载静态 Android 构建工具（aarch64，约 17 MB）：" >&2
            echo "  $STATIC_TOOLS_URL" >&2
            if ! download_file "$STATIC_TOOLS_URL" "$zip"; then
                echo "下载静态构建工具失败。" >&2
                return 1
            fi
        fi
    fi

    if [ "${SKIP_STATIC_TOOLS_HASH_CHECK:-0}" != "1" ] && command -v sha256sum >/dev/null 2>&1; then
        actual="$(sha256sum "$zip" | awk '{print $1}')"
        if [ "$actual" != "$STATIC_TOOLS_SHA256" ]; then
            echo "静态工具包 SHA-256 不匹配：" >&2
            echo "  实际：$actual" >&2
            echo "  期望：$STATIC_TOOLS_SHA256" >&2
            echo "如确认文件可信，可设置 SKIP_STATIC_TOOLS_HASH_CHECK=1 后重试。" >&2
            return 1
        fi
    fi

    rm -rf "$root"
    mkdir -p "$root"
    if ! unzip -q -o "$zip" -d "$root"; then
        echo "解压静态构建工具失败：$zip" >&2
        return 1
    fi
    aapt2="$(find "$root" -type f -path '*/build-tools/aapt2' 2>/dev/null | head -n 1 || true)"
    if [ -z "$aapt2" ]; then
        echo "静态工具包内没有 build-tools/aapt2。" >&2
        return 1
    fi
    chmod +x "$aapt2" 2>/dev/null || true
    if ! "$aapt2" version >/dev/null 2>&1; then
        echo "静态 aapt2 无法在当前环境运行：$aapt2" >&2
        return 1
    fi
    STATIC_TOOLS_DIR="$(dirname "$(dirname "$aapt2")")"
    chmod +x "$STATIC_TOOLS_DIR/build-tools/"* 2>/dev/null || true
    return 0
}

# 下载 R8/D8（Google Maven）。
ensure_r8() {
    local jar=""
    if [ -n "$R8_JAR" ]; then
        if [ ! -s "$R8_JAR" ]; then
            echo "指定的 R8_JAR 不存在或为空：$R8_JAR" >&2
            return 1
        fi
        return 0
    fi
    if ! [[ "$R8_VERSION" =~ ^[0-9A-Za-z._-]+$ ]]; then
        echo "非法的 R8_VERSION：$R8_VERSION" >&2
        return 1
    fi
    jar="$TOOLS_DIR/r8-$R8_VERSION.jar"
    if [ -s "$jar" ] && unzip -tqq "$jar" >/dev/null 2>&1; then
        R8_JAR="$jar"
        return 0
    fi
    echo "下载 R8/D8 $R8_VERSION（约 12 MB）：" >&2
    if ! download_file \
        "https://dl.google.com/dl/android/maven2/com/android/tools/r8/$R8_VERSION/r8-$R8_VERSION.jar" \
        "$jar"; then
        echo "下载 R8 失败。可手动下载 r8-$R8_VERSION.jar 放到 $jar，或设置 R8_JAR=...。" >&2
        return 1
    fi
    if ! unzip -tqq "$jar" >/dev/null 2>&1; then
        rm -f "$jar"
        echo "R8 jar 校验失败（不是有效 zip）：$jar" >&2
        return 1
    fi
    R8_JAR="$jar"
    return 0
}

create_password() {
    if command -v openssl >/dev/null 2>&1; then
        openssl rand -hex 20
    else
        od -An -N20 -tx1 /dev/urandom | tr -d ' \n'
    fi
}

# 生成并复用 keystore；密码保存在 keys/<name>.pass。
ensure_keystore() { # name alias
    local name="$1" alias="$2"
    local ks="$KEYS_DIR/$name.p12" passfile="$KEYS_DIR/$name.pass"
    local pass=""

    if [ ! -s "$ks" ]; then
        if [ ! -f "$passfile" ]; then
            ( umask 077; create_password > "$passfile" )
            chmod 600 "$passfile" 2>/dev/null || true
        fi
        pass="$(tr -d '\r\n' < "$passfile")"
        [ -n "$pass" ] || fail "keystore 密码文件为空：$passfile"
        if [ ! -s "$ks" ]; then
            echo "生成签名密钥：$ks（alias=$alias）"
            if ! keytool -genkeypair -keystore "$ks" -storetype PKCS12 \
                -alias "$alias" -keyalg RSA -keysize 2048 -validity 10000 \
                -storepass "$pass" -dname "CN=WordPals, OU=WordPals, O=WordPals, C=CN" \
                -noprompt >/dev/null 2>&1; then
                fail "生成 keystore 失败：$ks"
            fi
            chmod 600 "$ks" 2>/dev/null || true
        fi
    fi
    [ -s "$ks" ] || fail "keystore 不存在：$ks"
    [ -f "$passfile" ] || fail "缺少 keystore 密码文件：$passfile（请恢复它，或同时删除 $ks 和 $passfile 后重新生成）"
}

source_from_passfile() {
    tr -d '\r\n' < "$1"
}

# App 同步：有 www 用真实网页，没有则用占位页。
sync_assets() {
    rm -rf "$WWW_DST"
    mkdir -p "$WWW_DST"
    if [ -d "$WWW_SRC" ]; then
        if [ ! -f "$WWW_SRC/index.html" ]; then
            fail "网页目录存在但缺少入口文件：$WWW_SRC/index.html"
        fi
        cp -a "$WWW_SRC/." "$WWW_DST/"
        WWW_SOURCE_DESC="真实网页目录 $WWW_SRC"
    else
        cp -a "$PLACEHOLDER_DIR/." "$WWW_DST/"
        WWW_SOURCE_DESC="占位页 $PLACEHOLDER_DIR（未找到 $WWW_SRC）"
    fi
    ASSET_COUNT="$(find "$WWW_DST" -type f | wc -l | tr -d ' ')"
}

# ---------------------------------------------------------------------------
# 基础检查
# ---------------------------------------------------------------------------
for tool in java javac jar keytool unzip sha256sum; do
    if ! command -v "$tool" >/dev/null 2>&1; then
        fail "缺少命令 $tool（需要 JDK 17+ 与 unzip，请检查 JAVA_HOME 和 PATH）"
    fi
done
if ! command -v curl >/dev/null 2>&1 && ! command -v wget >/dev/null 2>&1; then
    fail "缺少 curl 或 wget，无法在需要时下载 R8/静态构建工具"
fi

if [ ! -f "$ANDROID_JAR" ]; then
    cat >&2 <<EOF
错误：找不到 Android 平台 jar：$ANDROID_JAR

请先安装 platform（把 sdkmanager 路径按实际调整）：
  export ANDROID_HOME=$ANDROID_HOME
  yes | "\$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" --licenses --sdk_root="\$ANDROID_HOME"
  "\$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" "platforms;$ANDROID_PLATFORM" --sdk_root="\$ANDROID_HOME"

或者用 ANDROID_JAR=/path/to/android.jar 指向已有的 android.jar。
EOF
    exit 1
fi

if ! [[ "$VERSION_CODE" =~ ^[0-9]+$ ]]; then
    fail "VERSION_CODE 必须是数字：$VERSION_CODE"
fi
[ -n "$VERSION_NAME" ] || fail "VERSION_NAME 不能为空"

mkdir -p "$BUILD_DIR" "$OUT_DIR" "$KEYS_DIR" "$TOOLS_DIR"

# ---------------------------------------------------------------------------
# 同步网页资源
# ---------------------------------------------------------------------------
sync_assets
echo "网页来源：$WWW_SOURCE_DESC"
echo "网页文件数：$ASSET_COUNT"

# ---------------------------------------------------------------------------
# 选择工具
# ---------------------------------------------------------------------------
SDK_BUILD_TOOLS=""
if [ -d "$ANDROID_HOME/build-tools" ]; then
    exact="$ANDROID_HOME/build-tools/$BUILD_TOOLS_VERSION"
    if [ -x "$exact/aapt2" ] && "$exact/aapt2" version >/dev/null 2>&1; then
        SDK_BUILD_TOOLS="$exact"
    else
        while IFS= read -r candidate; do
            if [ -x "$candidate/aapt2" ] && "$candidate/aapt2" version >/dev/null 2>&1; then
                SDK_BUILD_TOOLS="$candidate"
                break
            fi
        done < <(ls -1d "$ANDROID_HOME"/build-tools/*/ 2>/dev/null | sort -Vr || true)
    fi
fi

AAPT2=""
if [ -n "$SDK_BUILD_TOOLS" ] && [ -x "$SDK_BUILD_TOOLS/aapt2" ]; then
    AAPT2="$SDK_BUILD_TOOLS/aapt2"
fi
if [ -z "$AAPT2" ]; then
    # 这套 x86_64 的官方 build-tools 在 arm64 手机上跑不了；优先使用 Debian 的
    # aarch64 aapt2，避免每次构建都先去下载静态工具包（下载失败会等很久）。
    if [ -x "$DEBIAN_BT_DIR/aapt2" ] && "$DEBIAN_BT_DIR/aapt2" version >/dev/null 2>&1; then
        echo "警告：退回使用系统自带的旧版 aapt2：$DEBIAN_BT_DIR/aapt2" >&2
        AAPT2="$DEBIAN_BT_DIR/aapt2"
    elif ensure_static_tools; then
        AAPT2="$STATIC_TOOLS_DIR/build-tools/aapt2"
    else
        fail "没有可用的 aapt2。请安装 build-tools（sdkmanager \"build-tools;34.0.0\"），或手动设置 ANDROID_SDK_TOOLS_ZIP 提供静态 aarch64 工具包。"
    fi
fi

ZIPALIGN=""
if [ -n "$SDK_BUILD_TOOLS" ] && [ -x "$SDK_BUILD_TOOLS/zipalign" ]; then
    ZIPALIGN="$SDK_BUILD_TOOLS/zipalign"
elif [ -n "$STATIC_TOOLS_DIR" ] && [ -x "$STATIC_TOOLS_DIR/build-tools/zipalign" ]; then
    ZIPALIGN="$STATIC_TOOLS_DIR/build-tools/zipalign"
elif [ -x "$DEBIAN_BT_DIR/zipalign" ]; then
    ZIPALIGN="$DEBIAN_BT_DIR/zipalign"
fi
[ -n "$ZIPALIGN" ] || fail "没有可用的 zipalign（可用 build-tools 或 Debian 自带的 /usr/lib/android-sdk/build-tools/debian/zipalign）"

APKSIGNER=""
if [ -n "$SDK_BUILD_TOOLS" ] && [ -x "$SDK_BUILD_TOOLS/apksigner" ]; then
    APKSIGNER="$SDK_BUILD_TOOLS/apksigner"
elif [ -n "$STATIC_TOOLS_DIR" ] && [ -x "$STATIC_TOOLS_DIR/build-tools/apksigner" ]; then
    APKSIGNER="$STATIC_TOOLS_DIR/build-tools/apksigner"
elif [ -x "$DEBIAN_BT_DIR/apksigner" ]; then
    APKSIGNER="$DEBIAN_BT_DIR/apksigner"
fi
[ -n "$APKSIGNER" ] || fail "没有可用的 apksigner"

if ! ensure_r8; then
    fail "R8/D8 不可用，无法把 .class 转为 dex。"
fi

echo "aapt2：$AAPT2"
echo "zipalign：$ZIPALIGN"
echo "apksigner：$APKSIGNER"
echo "R8/D8：$R8_JAR"
echo "android.jar：$ANDROID_JAR"
echo "JDK：${JAVA_HOME:-（使用 PATH 中的 java/javac）}"

# ---------------------------------------------------------------------------
# 准备构建目录
# ---------------------------------------------------------------------------
rm -rf "$BUILD_DIR"
mkdir -p "$BUILD_DIR/res-compiled" "$BUILD_DIR/gen" "$BUILD_DIR/classes" "$BUILD_DIR/dex"
: > "$OUT_DIR/verification.txt"

VARIANTS=()
if [ "$BUILD_DEBUG" = 1 ]; then VARIANTS+=(debug); fi
if [ "$BUILD_RELEASE" = 1 ]; then VARIANTS+=(release); fi

# aapt2 编译资源。
echo "==> 编译 Android 资源"
"$AAPT2" compile --dir "$MAIN_DIR/res" -o "$BUILD_DIR/resources.zip"

# aapt2 链接：生成资源 APK（含 AndroidManifest、assets）和 R.java。
link_apk() { # variant generate_java(1|0)
    local variant="$1" gen_java="$2"
    local out="$BUILD_DIR/base-$variant.apk"
    local args=(link -o "$out" -I "$ANDROID_JAR"
        --manifest "$MAIN_DIR/AndroidManifest.xml"
        "$BUILD_DIR/resources.zip" -A "$MAIN_DIR/assets"
        --version-code "$VERSION_CODE" --version-name "$VERSION_NAME")
    if [ "$gen_java" = 1 ]; then
        args+=(--java "$BUILD_DIR/gen")
    fi
    if [ "$variant" = debug ]; then
        args+=(--debug-mode)
    fi
    "$AAPT2" "${args[@]}"
}

first_variant=1
for variant in "${VARIANTS[@]}"; do
    echo "==> 链接 APK 资源与清单（$variant）"
    if [ "$first_variant" = 1 ]; then
        link_apk "$variant" 1
        first_variant=0
    else
        link_apk "$variant" 0
    fi
done

# javac 编译 Java 源码（含生成的 R.java）。
echo "==> 编译 Java 源码"
: > "$BUILD_DIR/java-sources.txt"
find "$MAIN_DIR/java" "$BUILD_DIR/gen" -type f -name '*.java' -print > "$BUILD_DIR/java-sources.txt"
if [ ! -s "$BUILD_DIR/java-sources.txt" ]; then
    fail "没有找到 Java 源码"
fi
javac -encoding UTF-8 -source 8 -target 8 -Xlint:-options \
    -bootclasspath "$ANDROID_JAR" -d "$BUILD_DIR/classes" \
    @"$BUILD_DIR/java-sources.txt"
CLASS_COUNT="$(find "$BUILD_DIR/classes" -type f -name '*.class' | wc -l | tr -d ' ')"
if [ "$CLASS_COUNT" -eq 0 ]; then
    fail "javac 没有生成 .class 文件"
fi

# D8 转 dex。
echo "==> D8 转换 classes.dex"
mapfile -t CLASS_FILES < <(find "$BUILD_DIR/classes" -type f -name '*.class' | sort)
java -Xmx1g -cp "$R8_JAR" com.android.tools.r8.D8 \
    --release --min-api 24 --lib "$ANDROID_JAR" --output "$BUILD_DIR/dex" \
    "${CLASS_FILES[@]}"
[ -f "$BUILD_DIR/dex/classes.dex" ] || fail "D8 没有生成 classes.dex"

# 组装并签名（每个变体）。
if [ "$BUILD_DEBUG" = 1 ]; then
    ensure_keystore debug androiddebugkey
fi
if [ "$BUILD_RELEASE" = 1 ]; then
    ensure_keystore release wordpals-release
fi

sign_and_verify() { # keyname alias input output variant
    local keyname="$1" alias="$2" input="$3" output="$4" variant="$5"
    local ks="$KEYS_DIR/$keyname.p12" passfile="$KEYS_DIR/$keyname.pass"
    local pass=""
    pass="$(source_from_passfile "$passfile")"
    [ -n "$pass" ] || fail "keystore 密码文件为空：$passfile"
    rm -f "$output"
    if ! WORDPALS_KS_PASS="$pass" "$APKSIGNER" sign \
        --ks "$ks" --ks-key-alias "$alias" \
        --ks-pass env:WORDPALS_KS_PASS --key-pass env:WORDPALS_KS_PASS \
        --v1-signing-enabled true --v2-signing-enabled true --v3-signing-enabled true \
        --out "$output" "$input"; then
        fail "apksigner 签名失败：$output"
    fi
    local report="$BUILD_DIR/verify-$variant.txt"
    if ! "$APKSIGNER" verify --verbose --print-certs "$output" > "$report" 2>&1; then
        cat "$report" >&2
        fail "apksigner 校验失败：$output"
    fi
    {
        echo "===== $output ====="
        cat "$report"
        echo
    } >> "$OUT_DIR/verification.txt"
}

for variant in "${VARIANTS[@]}"; do
    base="$BUILD_DIR/base-$variant.apk"
    aligned="$BUILD_DIR/aligned-$variant.apk"
    echo "==> 打包、对齐、签名（$variant）"
    # 把 classes.dex 放进 APK 根部。-M 避免 jar 自动添加 MANIFEST.MF。
    jar ufM "$base" -C "$BUILD_DIR/dex" classes.dex
    "$ZIPALIGN" -f 4 "$base" "$aligned"
    if [ "$variant" = debug ]; then
        out_apk="$OUT_DIR/wordpals-debug.apk"
        sign_and_verify debug androiddebugkey "$aligned" "$out_apk" "$variant"
    else
        out_apk="$OUT_DIR/wordpals-release.apk"
        sign_and_verify release wordpals-release "$aligned" "$out_apk" "$variant"
    fi
done

# ---------------------------------------------------------------------------
# 汇总输出
# ---------------------------------------------------------------------------
print_apk_info() {
    local apk="$1" size="" sha=""
    size="$(du -h "$apk" | awk '{print $1}')"
    sha="$(sha256sum "$apk" | awk '{print $1}')"
    printf '\nAPK：%s\n' "$apk"
    printf '  大小：%s\n' "$size"
    printf '  SHA-256：%s\n' "$sha"
    echo "  apksigner verify："
    "$APKSIGNER" verify --verbose --print-certs "$apk" 2>&1 \
        | grep -E '^(Verifies|Verified using v[123] scheme|Number of signers|Signer #1 certificate (DN|SHA-256 digest)|WARNING)' \
        | sed 's/^/    /' || true
    echo "  aapt2 dump badging："
    "$AAPT2" dump badging "$apk" 2>/dev/null \
        | awk '/^package:/ || /^sdkVersion:/ || /^targetSdkVersion:/ || /^application-label:/ || /^application-debuggable/ || /^launchable-activity:/ {print "    " $0}' || true
    {
        echo "===== $apk badging ====="
        "$AAPT2" dump badging "$apk" 2>/dev/null \
            | awk '/^package:/ || /^sdkVersion:/ || /^targetSdkVersion:/ || /^application-label:/ || /^application-debuggable/ || /^launchable-activity:/'
        echo
    } >> "$OUT_DIR/verification.txt" || true
}

echo
echo "================ 构建完成 ================"
echo "应用名：词汇豹豹    包名：com.wordpals.app"
echo "版本：versionCode=$VERSION_CODE versionName=$VERSION_NAME"
echo "网页来源：$WWW_SOURCE_DESC（$ASSET_COUNT 个文件）"
for variant in "${VARIANTS[@]}"; do
    if [ "$variant" = debug ]; then
        print_apk_info "$OUT_DIR/wordpals-debug.apk"
    else
        print_apk_info "$OUT_DIR/wordpals-release.apk"
    fi
done
echo
echo "签名密钥目录：$KEYS_DIR（*.pass 是明文密码，请妥善备份且不要外传）"
echo "校验记录已写入：$OUT_DIR/verification.txt"
