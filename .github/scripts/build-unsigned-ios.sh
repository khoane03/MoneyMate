#!/usr/bin/env bash
set -euo pipefail

tag=$1
build_number=$2
output_dir=$3

if [[ ! "$tag" =~ ^ios-unsigned-v([0-9]+\.[0-9]+\.[0-9]+)$ ]]; then
  echo "Expected a release tag such as ios-unsigned-v0.1.0." >&2
  exit 1
fi
version=${BASH_REMATCH[1]}
if [[ ! "$build_number" =~ ^[0-9]+$ ]]; then
  echo "Expected a numeric build number." >&2
  exit 1
fi

url=${SUPABASE_URL:-}
publishable_key=${SUPABASE_PUBLISHABLE_KEY:-}
if [[ ! "$url" =~ ^https://[A-Za-z0-9.-]+/?$ ||
      ! "$publishable_key" =~ ^sb_publishable_[A-Za-z0-9_-]+$ ]]; then
  echo "Set IOS_SUPABASE_URL and IOS_SUPABASE_PUBLISHABLE_KEY in Actions variables." >&2
  exit 1
fi

mkdir -p "$output_dir"
work_dir=$(mktemp -d "$output_dir/ios-unsigned.XXXXXXXX")
trap 'rm -rf "$work_dir"' EXIT
# Build from a copy so the developer's Local.xcconfig is never overwritten.
cp -R ios/MoneyMate ios/MoneyMate.xcodeproj ios/MoneyMateTests "$work_dir/"
mkdir "$work_dir/Config"
cp ios/Config/App.xcconfig "$work_dir/Config/"
printf 'MONEYMATE_SUPABASE_URL = https:/$()/%s\nMONEYMATE_SUPABASE_PUBLISHABLE_KEY = %s\n' \
  "${url#https://}" "$publishable_key" > "$work_dir/Config/Local.xcconfig"

xcodebuild -quiet archive -project "$work_dir/MoneyMate.xcodeproj" -scheme MoneyMate \
  -configuration Release -destination 'generic/platform=iOS' \
  -derivedDataPath "$work_dir/DerivedData" -archivePath "$work_dir/MoneyMate.xcarchive" \
  CODE_SIGNING_ALLOWED=NO MARKETING_VERSION="$version" CURRENT_PROJECT_VERSION="$build_number"

app="$work_dir/MoneyMate.xcarchive/Products/Applications/MoneyMate.app"
plist="$app/Info.plist"
test -x "$app/MoneyMate"
test "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleSupportedPlatforms:0' "$plist")" = iPhoneOS
test "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$plist")" = "$version"
test "$(/usr/libexec/PlistBuddy -c 'Print :SupabaseURL' "$plist")" = "$url"
test "$(/usr/libexec/PlistBuddy -c 'Print :SupabasePublishableKey' "$plist")" = "$publishable_key"
test ! -e "$app/embedded.mobileprovision"
if codesign --display "$app" >/dev/null 2>&1; then
  echo "Expected an unsigned app." >&2
  exit 1
fi

mkdir -p "$work_dir/package/Payload"
ditto "$app" "$work_dir/package/Payload/MoneyMate.app"
ditto -c -k --norsrc "$work_dir/package" "$work_dir/MoneyMate.ipa"
unzip -tq "$work_dir/MoneyMate.ipa"
unzip -p "$work_dir/MoneyMate.ipa" Payload/MoneyMate.app/Info.plist >/dev/null
mv "$work_dir/MoneyMate.ipa" "$output_dir/MoneyMate-$tag.ipa"
