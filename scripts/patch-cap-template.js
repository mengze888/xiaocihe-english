/* CI 构建辅助：给 Capacitor 的 android 工程模板补上相机权限。
   背景：@capacitor/camera v6 不再自带 CAMERA 权限声明，由宿主 App 自己加；
   而 CI 每次 `cap add android` 都用全新模板（只有 INTERNET），导致拍照权限被拒。
   本脚本在 npm install（postinstall）时改写 @capacitor/cli 内的
   android-template.tar.gz，把权限写进模板的 AndroidManifest.xml。
   幂等：已包含 CAMERA 权限则不重复处理。 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const NAME = 'app/src/main/AndroidManifest.xml';
const PERMS =
  '    <uses-permission android:name="android.permission.CAMERA" />\n' +
  '    <uses-permission android:name="android.permission.READ_EXTERNAL_STORAGE" android:maxSdkVersion="32" />\n' +
  '    <uses-permission android:name="android.permission.WRITE_EXTERNAL_STORAGE" android:maxSdkVersion="28" />\n';

function main() {
  const tgz = path.join(__dirname, '..', 'node_modules', '@capacitor/cli', 'assets', 'android-template.tar.gz');
  if (!fs.existsSync(tgz)) { console.log('patch-cap-template: template not found, skip'); return; }
  const raw = zlib.gunzipSync(fs.readFileSync(tgz));

  /* 定位清单条目 */
  let off = 0, mOff = -1, mSize = 0;
  while (off + 512 <= raw.length) {
    const h = raw.slice(off, off + 512);
    if (h[0] === 0) break; /* tar 结束标记 */
    const name = h.slice(0, 100).toString('binary').replace(/\0+$/, '');
    const size = parseInt(h.slice(124, 136).toString('binary').replace(/[^0-7]/g, ''), 8) || 0;
    if (name === NAME) { mOff = off; mSize = size; break; }
    off += 512 + Math.ceil(size / 512) * 512;
  }
  if (mOff < 0) { console.log('patch-cap-template: manifest entry not found, skip'); return; }

  const dataStart = mOff + 512;
  const manifest = raw.slice(dataStart, dataStart + mSize).toString('utf8');
  if (manifest.indexOf('android.permission.CAMERA') !== -1) { console.log('patch-cap-template: already patched'); return; }

  /* 插入权限并重建 tar（重算头部大小与校验和） */
  const newM = manifest.replace('</manifest>', PERMS + '</manifest>');
  const newData = Buffer.from(newM, 'utf8');
  const newPad = Math.ceil(newData.length / 512) * 512 - newData.length;

  const head = Buffer.from(raw.slice(mOff, mOff + 512));
  head.write(newData.length.toString(8).padStart(11, '0') + '\0', 124, 'binary');
  head.fill(' ', 148, 156); /* 清空校验和字段后重算 */
  let sum = 0;
  for (let i = 0; i < 512; i++) sum += head[i];
  head.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 'binary');

  const tailStart = dataStart + Math.ceil(mSize / 512) * 512;
  const out = Buffer.concat([
    raw.slice(0, mOff), head, newData, Buffer.alloc(newPad, 0), raw.slice(tailStart)
  ]);
  fs.writeFileSync(tgz, zlib.gzipSync(out, { level: 6 }));
  console.log('patch-cap-template: CAMERA permissions added to android template manifest');
}

main();
