// build/after-pack.js — electron-builder afterPack hook (Windows only).
//
// Sets the app icon and the version details ("Hear a Smile", Joshua Osayamen)
// inside "Hear a Smile.exe" using resedit, a pure-JavaScript resource editor.
// electron-builder would normally use rcedit for this, which needs Wine when
// building on Linux or macOS; this hook works on any build machine.

'use strict';

const fs = require('fs');
const path = require('path');
const ResEdit = require('resedit');

exports.default = async function afterPack(context) {
    if (context.electronPlatformName !== 'win32') return;
    const { productFilename, info } = context.packager.appInfo
        ? { productFilename: context.packager.appInfo.productFilename, info: context.packager.appInfo }
        : {};
    const exePath = path.join(context.appOutDir, `${productFilename}.exe`);
    const icoPath = path.join(__dirname, 'icon.ico');

    const exe = ResEdit.NtExecutable.from(fs.readFileSync(exePath), { ignoreCert: true });
    const res = ResEdit.NtExecutableResource.from(exe);

    // Icon: replace every icon group Electron ships with ours.
    const iconFile = ResEdit.Data.IconFile.from(fs.readFileSync(icoPath));
    const groups = ResEdit.Resource.IconGroupEntry.fromEntries(res.entries);
    const targets = groups.length ? groups.map((g) => ({ id: g.id, lang: g.lang })) : [{ id: 1, lang: 1033 }];
    for (const t of targets) {
        ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, t.id, t.lang, iconFile.icons.map((i) => i.data));
    }

    // Version details shown in Properties > Details and in Task Manager.
    const [major, minor, patch] = String(info.version).split('.').map((n) => parseInt(n, 10) || 0);
    const vi = ResEdit.Resource.VersionInfo.fromEntries(res.entries)[0] || ResEdit.Resource.VersionInfo.createEmpty();
    const langs = vi.getAllLanguagesForStringValues();
    const lang = langs.length ? langs[0] : { lang: 1033, codepage: 1200 };
    vi.setFileVersion(major, minor, patch, 0, lang.lang);
    vi.setProductVersion(major, minor, patch, 0, lang.lang);
    vi.setStringValues(lang, {
        ProductName: info.productName,
        FileDescription: info.productName,
        CompanyName: 'Joshua Osayamen',
        LegalCopyright: `Copyright (c) ${new Date().getFullYear()} Joshua Osayamen. MIT License.`,
        OriginalFilename: `${productFilename}.exe`,
        InternalName: productFilename,
        FileVersion: info.version,
        ProductVersion: info.version,
    });
    vi.outputToResourceEntries(res.entries);

    res.outputResource(exe);
    fs.writeFileSync(exePath, Buffer.from(exe.generate()));
    console.log(`  • after-pack: set icon and version ${info.version} on ${path.basename(exePath)}`);
};
