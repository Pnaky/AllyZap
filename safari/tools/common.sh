# Společné pro safari/build.sh a safari/release.sh (source "$ROOT/tools/common.sh" – až po definici funkce die)

JSC=/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc

# Verze z manifest.json rozšíření ($1)
manifest_version() {
  /usr/bin/python3 -I -c 'import json, sys; print(json.load(open(sys.argv[1], encoding="utf-8"))["version"])' "$1"
}

# Nejnižší podporovaný macOS – stejný jako v Info.plist (tools/info_plist.py)
min_macos() {
  /usr/bin/python3 -I "$ROOT/tools/info_plist.py" min-macos
}

# Kontrola syntaxe všech .js ve složce $1 překladačem JavaScriptCore z macOS (stejný engine jako Safari);
# bez jsc se přeskočí
check_js_syntax() {
  local dir="$1" count=0 file
  [ -x "$JSC" ] || return 0
  while IFS= read -r -d '' file; do
    "$JSC" -e 'checkSyntax(arguments[0])' -- "$file" >/dev/null || die "chyba syntaxe v ${file#"$dir/"}"
    count=$((count + 1))
  done < <(find "$dir" -name '*.js' -print0)
  echo "syntaxe: $count souborů v pořádku"
}
