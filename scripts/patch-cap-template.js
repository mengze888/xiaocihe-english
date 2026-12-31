/* CI 构建辅助：给 Capacitor 的 android 工程模板打两个补丁。
   1) 相机权限：@capacitor/camera v6 不再自带 CAMERA 权限声明，由宿主 App 自己加；
      CI 每次 `cap add android` 都用全新模板（只有 INTERNET），导致拍照权限被拒。
      → 把权限写进模板的 AndroidManifest.xml。
   2) 清 Service Worker 数据：老版本 APK 在 WebView 里注册过 Service Worker，
      WebView 存储跨 APK 更新保留，老 SW 会一直用旧缓存拦截新代码，
      导致「更新无效 / 按键失灵 / 不发音」。→ 在 MainActivity.onCreate 里
      （WebView 创建前）删除 app_webview/Service Worker 目录，只清 SW，
      不动 Local Storage（用户的记录和生词本保留）。
   本脚本在 npm install（postinstall）时改写 @capacitor/cli 内的
   android-template.tar.gz。幂等：两个补丁各自检测，已打过就跳过。 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const MANIFEST = 'app/src/main/AndroidManifest.xml';
const PERMS =
  '    <uses-permission android:name="android.permission.CAMERA" />\n' +
  '    <uses-permission android:name="android.permission.READ_EXTERNAL_STORAGE" android:maxSdkVersion="32" />\n' +
  '    <uses-permission android:name="android.permission.WRITE_EXTERNAL_STORAGE" android:maxSdkVersion="28" />\n';

const MAIN_ACTIVITY = 'app/src/main/java/com/getcapacitor/myapp/MainActivity.java';
const MAIN_ACTIVITY_NEW =
  'package com.getcapacitor.myapp;\n' +
  '\n' +
  'import android.os.Bundle;\n' +
  '\n' +
  'import com.getcapacitor.BridgeActivity;\n' +
  '\n' +
  'public class MainActivity extends BridgeActivity {\n' +
  '    @Override\n' +
  '    protected void onCreate(Bundle savedInstanceState) {\n' +
  '        /* 启动即删 WebView 的 Service Worker 数据（WebView 尚未创建，安全）：\n' +
  '           老版本注册的 SW 会用旧缓存拦截新代码，导致更新无效/功能失灵。\n' +
  '           只删 SW 目录，不动 Local Storage（用户记录/生词本保留）。 */\n' +
  '        try {\n' +
  '            java.io.File swDir = new java.io.File(getApplicationInfo().dataDir, "app_webview/Service Worker");\n' +
  '            if (swDir.exists()) deleteRecursive(swDir);\n' +
  '        } catch (Exception e) { }\n' +
  '        super.onCreate(savedInstanceState);\n' +
  '    }\n' +
  '\n' +
  '    private static void deleteRecursive(java.io.File f) {\n' +
  '        java.io.File[] children = f.listFiles();\n' +
  '        if (children != null) {\n' +
  '            for (java.io.File c : children) deleteRecursive(c);\n' +
  '        }\n' +
  '        f.delete();\n' +
  '    }\n' +
  '}\n';

/* 在 tar 原始字节中定位某个条目（512 头 + 数据，逐条扫描） */
function findEntry(raw, name) {
  let off = 0;
  while (off + 512 <= raw.length) {
    const h = raw.slice(off, off + 512);
    if (h[0] === 0) break; /* tar 结束标记 */
    const ename = h.slice(0, 100).toString('binary').replace(/\0+$/, '');
    const size = parseInt(h.slice(124, 136).toString('binary').replace(/[^0-7]/g, ''), 8) || 0;
    if (ename === name) return { off, size };
    off += 512 + Math.ceil(size / 512) * 512;
  }
  return null;
}

/* 把某个条目的内容替换掉，重建整个 tar（重算该条目大小与校验和，其余字节原样保留） */
function replaceEntry(raw, name, newContent) {
  const ent = findEntry(raw, name);
  if (!ent) return null;
  const newData = Buffer.from(newContent, 'utf8');
  const newPad = Math.ceil(newData.length / 512) * 512 - newData.length;
  const dataStart = ent.off + 512;
  const tailStart = dataStart + Math.ceil(ent.size / 512) * 512;

  const head = Buffer.from(raw.slice(ent.off, ent.off + 512));
  head.write(newData.length.toString(8).padStart(11, '0') + '\0', 124, 'binary');
  head.fill(' ', 148, 156); /* 清空校验和字段后重算 */
  let sum = 0;
  for (let i = 0; i < 512; i++) sum += head[i];
  head.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 'binary');

  return Buffer.concat([
    raw.slice(0, ent.off), head, newData, Buffer.alloc(newPad, 0), raw.slice(tailStart)
  ]);
}

function main() {
  const tgz = path.join(__dirname, '..', 'node_modules', '@capacitor/cli', 'assets', 'android-template.tar.gz');
  if (!fs.existsSync(tgz)) { console.log('patch-cap-template: template not found, skip'); return; }
  let raw = zlib.gunzipSync(fs.readFileSync(tgz));
  let changed = false;

  /* 补丁 1：相机权限 */
  const m = findEntry(raw, MANIFEST);
  if (m) {
    const manifest = raw.slice(m.off + 512, m.off + 512 + m.size).toString('utf8');
    if (manifest.indexOf('android.permission.CAMERA') === -1) {
      const next = replaceEntry(raw, MANIFEST, manifest.replace('</manifest>', PERMS + '</manifest>'));
      if (next) { raw = next; changed = true; console.log('patch-cap-template: CAMERA permissions added'); }
    } else {
      console.log('patch-cap-template: CAMERA permissions already present');
    }
  }

  /* 补丁 2：MainActivity 启动清 Service Worker 数据 */
  const a = findEntry(raw, MAIN_ACTIVITY);
  if (a) {
    const src = raw.slice(a.off + 512, a.off + 512 + a.size).toString('utf8');
    if (src.indexOf('Service Worker') === -1) {
      const next = replaceEntry(raw, MAIN_ACTIVITY, MAIN_ACTIVITY_NEW);
      if (next) { raw = next; changed = true; console.log('patch-cap-template: MainActivity SW purge added'); }
    } else {
      console.log('patch-cap-template: MainActivity SW purge already present');
    }
  } else {
    console.log('patch-cap-template: MainActivity entry not found, skip purge patch');
  }

  if (changed) {
    fs.writeFileSync(tgz, zlib.gzipSync(raw, { level: 6 }));
    console.log('patch-cap-template: template updated');
  }
}

main();
