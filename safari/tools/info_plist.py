#!/usr/bin/env python3
"""Info.plist aplikace AllyZap a rozšíření – jediný zdroj pro safari/build.sh i Xcode projekt (tools/make-xcode.py),
ať se vlastní sestavení a sestavení pro App Store nerozcházejí. Hodnoty platí podle App Store Connect.

    python3 -I info_plist.py min-macos
        vypíše nejnižší podporovaný macOS (build.sh – cíl překladu Swiftu)
    python3 -I info_plist.py write <safari> <app Info.plist> <appex Info.plist> <bundle id> <verze> <sestavení> <ad hoc: true|false>
        zapíše oba soubory pro build.sh (jazyky = složky <safari>/macos/App/*.lproj)

make-xcode.py ho importuje (app_plist, ext_plist) s proměnnými Xcode místo hodnot – doplní je Xcode při sestavení.
"""

import plistlib
import sys
from pathlib import Path

APP_NAME = "AllyZap"
EXT_NAME = "AllyZap Extension"
MIN_MACOS = "13.0"
COPYRIGHT = "AllyZap © Jan Pňakovič, GNU GPL v3.0. Bez vztahu k Alza.cz a.s."
CATEGORY = "public.app-category.shopping"  # Stejně jako kategorie v App Store Connect

# Hodnoty pro Xcode projekt – doplní je Xcode z nastavení sestavení (make-xcode.py)
XCODE = {
    "app_executable": "$(EXECUTABLE_NAME)",
    "ext_executable": "$(EXECUTABLE_NAME)",
    "app_id": "$(PRODUCT_BUNDLE_IDENTIFIER)",
    "ext_id": "$(PRODUCT_BUNDLE_IDENTIFIER)",
    "version": "$(MARKETING_VERSION)",
    "build": "$(CURRENT_PROJECT_VERSION)",
    "min_macos": "$(MACOSX_DEPLOYMENT_TARGET)",
    "ext_package_type": "$(PRODUCT_BUNDLE_PACKAGE_TYPE)",
}


def languages(safari):
    """Jazyky aplikace = složky macos/App/<jazyk>.lproj (podle nich je pozná App Store i macOS)."""
    return sorted(path.stem for path in (Path(safari) / "macos/App").glob("*.lproj"))


def _common(values, executable, bundle_id):
    return {
        "CFBundleDevelopmentRegion": "en",
        "CFBundleExecutable": values[executable],
        "CFBundleIdentifier": values[bundle_id],
        "CFBundleInfoDictionaryVersion": "6.0",
        "CFBundleShortVersionString": values["version"],
        "CFBundleVersion": values["build"],
        "LSMinimumSystemVersion": values["min_macos"],
        "NSHumanReadableCopyright": COPYRIGHT,
    }


def app_plist(values, langs, extension_id, ad_hoc, xcode):
    """Info.plist aplikace. Xcode sám doplní ikonu (katalog AppIcon) a CFBundleSupportedPlatforms – build.sh je píše sám."""
    plist = {
        **_common(values, "app_executable", "app_id"),
        "CFBundleAllowMixedLocalizations": True,
        "CFBundleLocalizations": langs,
        "CFBundleDisplayName": APP_NAME,
        "CFBundleName": APP_NAME,
        "CFBundlePackageType": "APPL",
        "LSApplicationCategoryType": CATEGORY,
        "NSHighResolutionCapable": True,
        "NSPrincipalClass": "NSApplication",
        # Aplikace nic nešifruje (síť má jen Safari) – App Store Connect se pak na šifrování neptá
        "ITSAppUsesNonExemptEncryption": False,
        "AlzaExtensionBundleIdentifier": extension_id,
        "AlzaAdHocSigned": ad_hoc,
    }
    if not xcode:
        plist["CFBundleIconFile"] = "AppIcon"
        plist["CFBundleSupportedPlatforms"] = ["MacOSX"]
    return plist


def ext_plist(values, xcode):
    plist = {
        **_common(values, "ext_executable", "ext_id"),
        "CFBundleDisplayName": APP_NAME,
        "CFBundleName": EXT_NAME,
        "CFBundlePackageType": values["ext_package_type"],
        "NSExtension": {
            "NSExtensionPointIdentifier": "com.apple.Safari.web-extension",
            "NSExtensionPrincipalClass": "SafariWebExtensionHandler",
        },
    }
    if not xcode:
        plist["CFBundleSupportedPlatforms"] = ["MacOSX"]
    return plist


def fail(message):
    print(f"info_plist.py: {message}", file=sys.stderr)
    sys.exit(1)


def main(args):
    if args == ["min-macos"]:
        print(MIN_MACOS)
        return
    if len(args) != 8 or args[0] != "write" or args[7] not in ("true", "false"):
        fail("použití: info_plist.py min-macos | write <safari> <app plist> <appex plist> <bundle id> <verze> <sestavení> <true|false>")
    safari, app_out, ext_out, bundle_id, version, build, ad_hoc = args[1:]
    langs = languages(safari)
    if not langs:
        fail("v macos/App chybí jazykové složky *.lproj")
    ext_id = f"{bundle_id}.Extension"
    values = {
        "app_executable": APP_NAME,
        "ext_executable": EXT_NAME,
        "app_id": bundle_id,
        "ext_id": ext_id,
        "version": version,
        "build": build,
        "min_macos": MIN_MACOS,
        "ext_package_type": "XPC!",
    }
    with open(app_out, "wb") as handle:
        plistlib.dump(app_plist(values, langs, ext_id, ad_hoc == "true", xcode=False), handle)
    with open(ext_out, "wb") as handle:
        plistlib.dump(ext_plist(values, xcode=False), handle)


if __name__ == "__main__":
    main(sys.argv[1:])
