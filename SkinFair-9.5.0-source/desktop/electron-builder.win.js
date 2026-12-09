// Windows installer (.exe, NSIS), built on Linux without Wine:
//   ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ \
//   ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/ \
//   npx electron-builder --win nsis --x64 --config electron-builder.win.js
// The analysis server is the embeddable Windows Python from desktop/scripts/build_win_server.py (backend-win/).
// The .exe's icon and version details are written after packing with resedit (pure JavaScript, no Wine).
const path = require('path')
const fs = require('fs')
const base = require('./package.json').build

module.exports = {
  ...base,
  extraResources: [
    { from: 'backend-win', to: 'server', filter: ['**/*'] },
    { from: 'android', to: 'android', filter: ['SkinFair-AI.apk', 'SkinFair-AI.json'] },
  ],
  win: { ...base.win, target: [{ target: 'nsis', arch: ['x64'] }], signAndEditExecutable: false },
  nsis: { ...base.nsis, installerIcon: 'build/icon.ico', uninstallerIcon: 'build/icon.ico', installerHeaderIcon: 'build/icon.ico',
    artifactName: 'SkinFair-Setup-${version}-x64.${ext}', deleteAppDataOnUninstall: false },
  publish: null,
  async afterPack(ctx) {
    if (ctx.electronPlatformName !== 'win32') return
    const ResEdit = await import('resedit')
    const R = ResEdit.default || ResEdit
    const exePath = path.join(ctx.appOutDir, `${ctx.packager.appInfo.productFilename}.exe`)
    const exe = R.NtExecutable.from(fs.readFileSync(exePath))
    const res = R.NtExecutableResource.from(exe)
    const ico = R.Data.IconFile.from(fs.readFileSync(path.join(__dirname, 'build', 'icon.ico')))
    R.Resource.IconGroupEntry.replaceIconsForResource(res.entries, 1, 1033, ico.icons.map((i) => i.data))
    const version = ctx.packager.appInfo.version
    const [a, b, c] = version.split('.').map(Number)
    const vi = R.Resource.VersionInfo.fromEntries(res.entries)[0] || R.Resource.VersionInfo.createEmpty()
    vi.setFileVersion(a, b, c, 0, 1033)
    vi.setProductVersion(a, b, c, 0, 1033)
    vi.setStringValues({ lang: 1033, codepage: 1200 }, {
      ProductName: 'SkinFair', FileDescription: 'SkinFair', CompanyName: 'SkinFair',
      OriginalFilename: 'SkinFair.exe', InternalName: 'SkinFair', FileVersion: version, ProductVersion: version,
      LegalCopyright: 'SkinFair',
    })
    vi.outputToResourceEntries(res.entries)
    res.outputResource(exe)
    fs.writeFileSync(exePath, Buffer.from(exe.generate()))
  },
}
