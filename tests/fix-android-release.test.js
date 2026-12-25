import { it, expect } from 'vitest'
import { readFileSync } from 'node:fs'

// Verify the build contract without a keystore, Android SDK, device or deployment.
// Cordova defaults release to AAB and debug to APK. apksigner consumes only APK.
it('requests the same release artifact type that the signing and upload steps expect', () => {
  const workflow = readFileSync(new URL('../.github/workflows/build-android.yml', import.meta.url), 'utf8')
  const release = workflow.split('\n').map(l => l.trim()).filter(l => /^cordova build android --release(?:\s|$)/.test(l))
  expect(release).toHaveLength(1)
  const args = release[0].split(/\s+/)
  const delimiter = args.indexOf('--')
  const options = delimiter >= 0 ? args.slice(delimiter + 1) : []
  const type = options.find(arg => arg.startsWith('--packageType='))?.split('=')[1] ?? 'bundle'
  expect(type).toBe('apk')
  expect(workflow).toContain('"$out/release/app-release-unsigned.apk"')
  expect(workflow).toContain('path: shell/platforms/android/app/build/outputs/apk/${{ steps.apk_policy.outputs.file_name }}')
  expect(workflow).toContain('--out "$out/$APK_FILE"')
})

it('checks signing, APK package and versions before uploading production or explicit debug artifacts', () => {
  const workflow = readFileSync(new URL('../.github/workflows/build-android.yml', import.meta.url), 'utf8')
  expect(workflow).toContain('scripts/android-build-policy.mjs policy')
  expect(workflow).toContain('scripts/android-build-policy.mjs render')
  expect(workflow).toContain('if [ "$BUILD_MODE" = release ]')
  expect(workflow).toContain('elif [ "$BUILD_MODE" = debug ]')
  expect(workflow).toContain('apksigner" verify --verbose --print-certs')
  expect(workflow).toContain('aapt" dump badging')
  expect(workflow).toContain('scripts/android-build-policy.mjs verify')
  expect(workflow.indexOf('scripts/android-build-policy.mjs verify')).toBeLessThan(workflow.indexOf('actions/upload-artifact'))
  expect(workflow).toContain('EXPECTED_SIGNER_SHA256')
})
