// Digital Asset Links for the Google Play app (a Trusted Web Activity). With this file at
// /.well-known/assetlinks.json, Android trusts the app to open this site full screen, without a browser bar.
// Set TWA_PACKAGE (the app's package name) and TWA_SHA256 (its signing certificate fingerprints, comma
// separated: the upload key and the Google Play app signing key, both shown in Play Console).
export function assetLinks(env = process.env) {
  const pkg = String(env.TWA_PACKAGE || "").trim();
  const prints = String(env.TWA_SHA256 || "").split(/[,\s]+/).map((x) => x.trim().toUpperCase()).filter((x) => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(x));
  if (!/^[a-zA-Z][\w]*(\.[a-zA-Z][\w]*)+$/.test(pkg) || !prints.length) return null;
  return [{ relation: ["delegate_permission/common.handle_all_urls"], target: { namespace: "android_app", package_name: pkg, sha256_cert_fingerprints: prints } }];
}
