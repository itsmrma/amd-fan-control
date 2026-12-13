import { test, expect } from '@playwright/test';

// Exercise the real frontend with isolated IPC. These tests never access the GPU.
test.beforeEach(async ({ page }) => {
  await page.route('**/node_modules/.vite/deps/@tauri-apps_api_core.js*', route => route.fulfill({
    contentType: 'text/javascript',
    body: 'export const isTauri=()=>true; export const invoke=(name,args)=>window.mockInvoke(name,args);',
  }));
  await page.route('**/node_modules/.vite/deps/@tauri-apps_api_event.js*', route => route.fulfill({
    contentType: 'text/javascript',
    body: 'export const listen=async(name,fn)=>{window.emitStatus=()=>fn({payload:structuredClone(window.gpu)});return ()=>{};};',
  }));
  await page.addInitScript(() => {
    const adapter = { id: 'pci:41:0:0', name: 'AMD Radeon RX 5600 XT', od_version: 8 };
    window.calls = [];
    window.gpu = {
      config: {
        schema_version: 1, adapter_id: adapter.id,
        curve: [[40, 20], [50, 40], [65, 60], [75, 80], [85, 100]].map(([temperature, speed]) => ({ temperature, speed })),
        polling_ms: 2500, start_in_tray: false, custom_control_enabled: false, zero_rpm_below_percent: 25,
      },
      adapters: [adapter], selected: adapter,
      curve_info: {
        supported: true, zero_rpm_supported: true, zero_rpm_enabled: false,
        minimum: Array(5).fill({ temperature: 20, speed: 20 }),
        maximum: Array(5).fill({ temperature: 100, speed: 100 }),
      },
      sample: { edge_c: 38, hotspot_c: 40, rpm: 900, speed_percent: 25 },
      sampled_at_ms: Date.now(), manual: false, error: null, ready: true,
    };
    const saved = localStorage.getItem('test-config');
    if (saved) {
      window.gpu.config = JSON.parse(saved);
      // Model the confirmed worker snapshot after startup restoration.
      window.gpu.manual = window.gpu.config.custom_control_enabled;
    }
    window.mockInvoke = async (name, args) => {
      window.calls.push(name);
      const s = window.gpu;
      s.sampled_at_ms = Date.now();
      if (name === 'get_status') return structuredClone(s);
      if (name === 'autostart_enabled') return false;
      if (name === 'bundle_type') return window.bundleType ?? null;
      if (window.commandDelay) await new Promise(resolve => setTimeout(resolve, window.commandDelay));
      if (name === 'export_config') {
        if (window.exportError) throw window.exportError;
        window.exportedConfig = structuredClone(args.config);
        return 'C:\\Users\\Test\\amd-fan-control-settings.json';
      }
      if (name === 'import_config') {
        if (window.importError) throw window.importError;
        return structuredClone(window.importedConfig ?? null);
      }
      if (name === 'save_config') s.config = { ...structuredClone(args.config), custom_control_enabled: s.config.custom_control_enabled };
      if (name === 'apply_curve') {
        if (window.failApply) { s.manual = false; throw window.failApply; }
        s.manual = true;
        s.config.custom_control_enabled = true;
      }
      if (name === 'restore_automatic') {
        s.config.custom_control_enabled = false;
        localStorage.setItem('test-config', JSON.stringify(s.config));
        if (window.failRestore) throw 'Could not restore driver defaults. Keep the app open.';
        s.manual = false;
        s.error = null;
      }
      localStorage.setItem('test-config', JSON.stringify(s.config));
    };
    setInterval(() => { window.gpu.sampled_at_ms = Date.now(); window.emitStatus?.(); }, 1000);
  });
  await page.goto('/');
  await expect(page.getByRole('switch')).toBeEnabled();
});

for (const colorScheme of ['light', 'dark']) {
  test(`desktop fits the viewport in ${colorScheme} appearance`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    for (const [width, height] of [[1920, 1080], [1920, 1000], [1536, 824], [1366, 768], [1280, 720], [1200, 790]]) {
      await page.setViewportSize({ width, height });
      await expect.poll(() => page.evaluate(() => ({
        x: document.documentElement.scrollWidth - innerWidth,
        y: document.documentElement.scrollHeight - innerHeight,
      })), { message: `viewport ${width} × ${height}` }).toEqual({ x: 0, y: 0 });
      await expect(page.getByRole('button', { name: 'Use driver defaults' })).toBeInViewport({ ratio: 1 });
      await expect(page.locator('footer')).toBeInViewport({ ratio: 1 });
    }
  });
}

test('small windows keep settings reachable without horizontal overflow', async ({ page }) => {
  for (const width of [1199, 920, 680, 390]) {
    await page.setViewportSize({ width, height: 650 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await page.getByRole('button', { name: 'Save all changes' }).scrollIntoViewIfNeeded();
    await expect(page.getByRole('button', { name: 'Save all changes' })).toBeInViewport();
  }
});

test('sensor choice updates the chart, persists, and locks while active', async ({ page }) => {
  const sensor = page.getByRole('combobox', { name: 'Curve temperature' });
  await expect(sensor).toHaveValue('gpu');
  await sensor.selectOption('hotspot');
  await expect(page.locator('#temperature-axis')).toHaveText('Hotspot temperature (°C)');
  await expect(page.locator('#zero-feedback')).toContainText('hotspot temperature');
  await expect(page.getByRole('switch')).toBeDisabled();
  await page.getByRole('button', { name: 'Save all changes' }).click();
  expect(await page.evaluate(() => window.gpu.config.temperature_source)).toBe('hotspot');
  await page.getByRole('switch').check();
  await expect(sensor).toBeDisabled();
  await page.getByRole('switch').uncheck();
  await expect(sensor).toBeEnabled();
  await expect(sensor).toHaveValue('hotspot');
});

for (const colorScheme of ['light', 'dark']) {
test(`curve fields stay uniform and readable while resizing in ${colorScheme}`, async ({ page }) => {
  await page.emulateMedia({ colorScheme });
  for (const width of [1920, 1366, 1120, 1024, 920, 900, 899, 760, 701, 700, 680, 520, 390]) {
    await page.setViewportSize({ width, height: 790 });
    const sizes = await page.locator('.points input').evaluateAll(fields => fields.map(field => {
      const { width, height } = field.getBoundingClientRect();
      return { width, height };
    }));
    expect(Math.min(...sizes.map(s => s.width)), `field width at ${width}px`).toBeGreaterThanOrEqual(60);
    expect(Math.max(...sizes.map(s => s.height)) - Math.min(...sizes.map(s => s.height)), `field heights at ${width}px`).toBeLessThan(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), `page overflow at ${width}px`).toBe(width);
    if ([1366, 920, 390].includes(width)) await page.screenshot({ path: test.info().outputPath(`layout-${width}.png`), fullPage: true });
  }
});
}

test('missing selected sensor blocks activation but keeps restoration available', async ({ page }) => {
  await page.getByRole('combobox', { name: 'Curve temperature' }).selectOption('hotspot');
  await page.getByRole('button', { name: 'Save all changes' }).click();
  await page.evaluate(() => { window.gpu.sample.hotspot_c = null; window.emitStatus(); });
  await expect(page.getByRole('switch')).toBeDisabled();
  await expect(page.locator('#control-help')).toContainText('Selected temperature sensor unavailable');
  await expect(page.getByRole('button', { name: 'Use driver defaults' })).toBeEnabled();
});

test('chart dragging and keyboard editing still work after reflow', async ({ page }) => {
  for (const width of [1366, 920, 390]) {
    await page.setViewportSize({ width, height: 790 });
    const field = page.getByRole('spinbutton', { name: 'Point 2, temperature in degrees Celsius', exact: true });
    await field.fill('50');
    await page.getByRole('spinbutton', { name: 'Point 2, fan speed in percent', exact: true }).fill('40');
    const point = page.locator('#hit-1');
    await page.locator('#chart').scrollIntoViewIfNeeded();
    const { x, y, width: w, height: h } = await point.boundingBox();
    await page.mouse.move(x + w / 2, y + h / 2);
    await page.mouse.down();
    await page.mouse.move(x + w / 2 + 16, y + h / 2 - 8, { steps: 5 });
    await page.mouse.up();
    expect(Number(await field.inputValue())).toBeGreaterThan(50);
    const previous = Number(await field.inputValue());
    await point.focus();
    await page.keyboard.press('ArrowLeft');
    await expect(field).toHaveValue(String(previous - 1));
    await expect(page.locator('body')).not.toHaveClass('dragging');
  }
});

test('save, switch on, switch off and retain the saved curve', async ({ page }) => {
  const control = page.getByRole('switch');
  await page.getByRole('spinbutton', { name: 'Point 2, fan speed in percent', exact: true }).fill('45');
  await expect(control).toBeDisabled();
  await page.getByRole('button', { name: 'Save curve & settings' }).click();
  await expect(control).toBeEnabled();
  expect(await page.evaluate(() => window.calls.includes('apply_curve'))).toBe(false);
  await control.check();
  await expect(control).toBeChecked();
  await expect(page.locator('#mode')).toHaveText('Custom curve active');
  await expect(page.getByRole('spinbutton', { name: 'Point 2, fan speed in percent', exact: true })).toBeDisabled();
  await control.uncheck();
  await expect(control).not.toBeChecked();
  await expect(control).toBeEnabled();
  await expect(page.getByRole('spinbutton', { name: 'Point 2, fan speed in percent', exact: true })).toHaveValue('45');
  expect(await page.evaluate(() => window.calls.filter(c => c !== 'get_status' && c !== 'autostart_enabled')))
    .toEqual(['save_config', 'apply_curve', 'restore_automatic']);
});

test('exports the current draft as portable JSON settings', async ({ page }) => {
  await page.getByRole('spinbutton', { name: 'Point 2, fan speed in percent', exact: true }).fill('45');
  await page.getByRole('button', { name: 'Export settings…' }).click();
  await expect(page.locator('#backup-feedback')).toContainText('Settings exported to');
  const exported = await page.evaluate(() => window.exportedConfig);
  expect(exported.curve[1].speed).toBe(45);
  expect(exported.custom_control_enabled).toBe(false);
  expect(exported.zero_rpm_below_percent).toBe(25);
});

test('imports JSON settings into the draft without applying them', async ({ page }) => {
  await page.evaluate(() => {
    window.importedConfig = {
      schema_version: 1, adapter_id: 'pci:99:0:0',
      curve: [[35, 20], [45, 35], [60, 55], [72, 78], [84, 100]].map(([temperature, speed]) => ({ temperature, speed })),
      polling_ms: 3000, temperature_source: 'hotspot', start_in_tray: true,
      custom_control_enabled: true, zero_rpm_below_percent: null,
    };
  });
  await page.getByRole('spinbutton', { name: 'Point 2, fan speed in percent', exact: true }).fill('45');
  await page.getByRole('button', { name: 'Import settings…' }).click();
  const confirmDialog = page.getByRole('dialog', { name: 'Replace unsaved changes?' });
  await expect(confirmDialog).toBeVisible();
  await expect(confirmDialog.getByRole('button', { name: 'Keep current draft' })).toBeFocused();
  await confirmDialog.getByRole('button', { name: 'Replace draft' }).click();
  await expect(confirmDialog).toBeHidden();
  await expect(page.locator('#backup-feedback')).toContainText('Imported settings');
  await expect(page.getByRole('spinbutton', { name: 'Point 1, temperature in degrees Celsius', exact: true })).toHaveValue('35');
  await expect(page.getByRole('combobox', { name: 'Curve temperature' })).toHaveValue('hotspot');
  await expect(page.getByRole('checkbox', { name: 'Start in system tray' })).toBeChecked();
  await expect(page.getByRole('button', { name: 'Save all changes' })).toBeEnabled();
  expect(await page.evaluate(() => window.calls.includes('apply_curve'))).toBe(false);
  await page.getByRole('button', { name: 'Save all changes' }).click();
  const saved = await page.evaluate(() => window.gpu.config);
  expect(saved.curve[0].temperature).toBe(35);
  expect(saved.polling_ms).toBe(3000);
  expect(saved.temperature_source).toBe('hotspot');
  expect(saved.start_in_tray).toBe(true);
  expect(saved.custom_control_enabled).toBe(false);
  expect(saved.adapter_id).toBe('pci:41:0:0');
});

test('invalid import reports an error without replacing the draft', async ({ page }) => {
  await page.evaluate(() => { window.importError = 'Unsupported configuration version'; });
  await page.getByRole('button', { name: 'Import settings…' }).click();
  await expect(page.getByRole('alert')).toContainText('Unsupported configuration version');
  await expect(page.locator('#backup-feedback')).toContainText('Could not import settings');
  await expect(page.getByRole('spinbutton', { name: 'Point 1, temperature in degrees Celsius', exact: true })).toHaveValue('40');
});

test('restart displays the confirmed saved custom-control choice', async ({ page }) => {
  const control = page.getByRole('switch');
  await control.check();
  await expect(control).toBeChecked();
  await expect(page.locator('#control-help')).toContainText('will resume when the app starts');
  await page.reload();
  await expect(control).toBeChecked();
  await expect(page.locator('#mode')).toHaveText('Custom curve active');
  expect(await page.evaluate(() => window.calls.includes('apply_curve'))).toBe(false);
  await control.uncheck();
  await page.reload();
  await expect(control).not.toBeChecked();
  await expect(page.locator('#mode')).toHaveText('Custom control off');
});

test('failed restore keeps custom control on and recovery remains available without telemetry', async ({ page }) => {
  const control = page.getByRole('switch');
  await control.check();
  await expect(control).toBeEnabled();
  await page.evaluate(() => {
    window.failRestore = true;
    window.gpu.sample = null;
    window.gpu.sampled_at_ms = null;
    window.gpu.curve_info.supported = false;
    window.emitStatus();
  });
  await expect(control).toBeEnabled();
  await control.click();
  await expect(control).toBeChecked();
  await expect(page.getByRole('alert')).toContainText('Could not restore driver defaults');
  await expect(page.getByRole('button', { name: 'Use driver defaults' })).toBeEnabled();
  await page.evaluate(() => { window.failRestore = false; });
  await page.getByRole('button', { name: 'Use driver defaults' }).click();
  await expect(control).not.toBeChecked();
  await expect(page.locator('#feedback')).toContainText('Driver default fan settings restored');
});

test('failed apply refreshes the confirmed mode and separates technical details', async ({ page }) => {
  const control = page.getByRole('switch');
  await page.evaluate(() => { window.failApply = 'The GPU driver does not support this Zero RPM change. Driver default fan settings restored.\n\nTechnical details: Zero RPM write (ADL -8)'; });
  await control.click();
  await expect(control).toBeEnabled();
  await expect(control).not.toBeChecked();
  await expect(page.locator('#error-message')).toContainText('Driver default fan settings restored');
  await expect(page.locator('#error-message')).not.toContainText('ADL -8');
  await expect(page.locator('#error-detail-text')).not.toBeVisible();
  await page.getByText('Technical details', { exact: true }).click();
  await expect(page.locator('#error-detail-text')).toHaveText('Zero RPM write (ADL -8)');
});

test('checks for a signed update and installs it from the header', async ({ page }) => {
  await page.route('**/node_modules/.vite/deps/@tauri-apps_plugin-updater.js*', route => route.fulfill({
    contentType: 'text/javascript',
    body: 'export const check=async()=>({version:"0.1.0-alpha.5",body:"Signed test release.",downloadAndInstall:async(cb)=>{cb({event:"Started",data:{contentLength:10}});cb({event:"Progress",data:{chunkLength:10}});cb({event:"Finished"});window.updateInstalled=true;}});',
  }));
  await page.route('**/node_modules/.vite/deps/@tauri-apps_plugin-process.js*', route => route.fulfill({
    contentType: 'text/javascript',
    body: 'export const relaunch=async()=>{window.relaunched=true;};',
  }));
  await page.getByRole('button', { name: 'Check for updates' }).click();
  await expect(page.getByRole('button', { name: 'Install v0.1.0-alpha.5' })).toBeEnabled();
  await expect(page.locator('#update-status')).toContainText('Version 0.1.0-alpha.5 is available');
  await page.getByRole('button', { name: 'Install v0.1.0-alpha.5' }).click();
  await expect.poll(() => page.evaluate(() => window.relaunched)).toBe(true);
  expect(await page.evaluate(() => window.updateInstalled)).toBe(true);
});

test('up-to-date confirmation can be dismissed and hides itself', async ({ page }) => {
  await page.route('**/node_modules/.vite/deps/@tauri-apps_plugin-updater.js*', route => route.fulfill({
    contentType: 'text/javascript',
    body: 'export const check=async()=>null;',
  }));
  await page.clock.install();
  await page.getByRole('button', { name: 'Check for updates' }).click();
  await expect(page.locator('#update-status')).toContainText('latest version');
  await page.clock.fastForward(8000);
  await expect(page.locator('#update-status')).toBeHidden();
  await page.getByRole('button', { name: 'Check for updates' }).click();
  await expect(page.locator('#update-status')).toContainText('latest version');
  await page.getByRole('button', { name: 'Dismiss update message' }).click();
  await expect(page.locator('#update-status')).toBeHidden();
});

test('long release notes stay collapsed and the banner stays compact', async ({ page }) => {
  const longNotes = 'Detailed change log entry with plenty of text. '.repeat(120);
  await page.route('**/node_modules/.vite/deps/@tauri-apps_plugin-updater.js*', route => route.fulfill({
    contentType: 'text/javascript',
    body: `export const check=async()=>({version:"0.1.0-alpha.9",body:${JSON.stringify(longNotes)},downloadAndInstall:async()=>{}});`,
  }));
  await page.getByRole('button', { name: 'Check for updates' }).click();
  await expect(page.locator('#update-status')).toContainText('Version 0.1.0-alpha.9 is available');
  await expect(page.locator('#update-notes-text')).not.toBeVisible();
  expect((await page.locator('#update-status').boundingBox()).height).toBeLessThan(90);
  await page.getByText('Release notes', { exact: true }).click();
  await expect(page.locator('#update-notes-text')).toBeVisible();
  expect((await page.locator('#update-notes-text').boundingBox()).height).toBeLessThanOrEqual(180);
  await page.getByRole('button', { name: 'Dismiss update message' }).click();
  await expect(page.locator('#update-status')).toBeHidden();
});

test('backup actions live at the bottom of the settings panel', async ({ page }) => {
  const panel = page.locator('.settings-panel');
  await expect(panel.getByRole('button', { name: 'Export settings…' })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Import settings…' })).toBeVisible();
  await expect(panel.locator('.backup')).toBeVisible();
  await expect(page.locator('.curve-panel').getByRole('button', { name: 'Export settings…' })).toHaveCount(0);
});

test('the legend explains the cutoff and buttons expose hover help', async ({ page }) => {
  await expect(page.locator('#zero-legend')).toContainText('fans may stop below 42 °C');
  await expect(page.locator('#zero-legend')).toContainText('Firmware decides');
  for (const button of await page.getByRole('button').all()) {
    // SVG point handles use role=button and expose their keyboard instructions in aria-label.
    if (await button.evaluate(e => e.tagName.toLowerCase() === 'button')) {
      expect((await button.getAttribute('title'))?.length).toBeGreaterThan(30);
    }
  }
  await page.getByRole('checkbox', { name: 'Allow fans to stop' }).uncheck();
  await expect(page.locator('#zero-legend')).toBeHidden();
});

test('uses OS-neutral login copy and omits Overdrive when inapplicable', async ({ page }) => {
  await expect(page.getByRole('checkbox', { name: 'Launch at login' })).toBeVisible();
  await expect(page.locator('body')).not.toContainText('Launch with Windows');
  await page.evaluate(() => {
    window.gpu.selected = { id: 'pci:03:00.0', name: 'AMD Radeon RX 7800 XT', od_version: null };
    window.gpu.adapters = [window.gpu.selected];
    window.emitStatus();
  });
  await expect(page.locator('#gpu-name')).toHaveText('AMD Radeon RX 7800 XT');
  await expect(page.locator('#gpu-name')).not.toContainText('Overdrive');
});

test('host-PWM-only backend disables Driver / firmware sensor with explanatory help', async ({ page }) => {
  await page.evaluate(() => {
    window.gpu.curve_info = {
      ...window.gpu.curve_info,
      supported: true,
      native_curve_supported: false,
      host_pwm_supported: true,
      writable: true,
    };
    window.emitStatus();
  });
  const firmwareOption = page.locator('#temperature-source option[value="firmware"]');
  await expect(firmwareOption).toBeDisabled();
  await expect(page.locator('#sensor-help')).toContainText('unavailable');
  await expect(page.getByRole('switch')).toBeEnabled();
});

test('read-only permission state blocks control writes while keeping telemetry and backup export usable', async ({ page }) => {
  await page.evaluate(() => {
    window.gpu.curve_info = {
      ...window.gpu.curve_info,
      supported: true,
      native_curve_supported: false,
      host_pwm_supported: true,
      writable: false,
    };
    window.emitStatus();
  });
  await expect(page.locator('#mode')).toHaveText('Read-only');
  await expect(page.getByRole('switch')).toBeDisabled();
  await expect(page.locator('#control-help')).toContainText('read-only');
  await expect(page.locator('#control-help')).toContainText('udev');
  await expect(page.locator('#feedback')).toContainText('udev');
  await expect(page.locator('#edge')).toContainText('38');
  await expect(page.getByRole('button', { name: 'Export settings…' })).toBeEnabled();
});

test('Zero RPM rejection keeps Allow fans to stop removable and hides raw details', async ({ page }) => {
  const control = page.getByRole('switch');
  const zeroRpm = page.getByRole('checkbox', { name: 'Allow fans to stop' });
  await expect(zeroRpm).toBeChecked();

  await page.evaluate(() => {
    window.failApply = 'The GPU driver rejected Zero RPM fan stop. Turn off ‘Allow fans to stop’, save, then try your custom curve again. Driver default fan settings restored.\n\nTechnical details: This GPU/driver does not support Zero RPM (pwm1_min > 0)';
    window.gpu.curve_info.zero_rpm_supported = false;
    window.emitStatus();
  });

  await control.click();
  await expect(control).not.toBeChecked();
  await expect(page.locator('#error-message')).toContainText('Allow fans to stop');
  await expect(page.locator('#error-message')).not.toContainText('pwm1_min');
  await page.getByText('Technical details', { exact: true }).click();
  await expect(page.locator('#error-detail-text')).toContainText('pwm1_min > 0');

  // Allow fans to stop stays removable even though zero_rpm_supported is false.
  await expect(zeroRpm).toBeEnabled();
  await zeroRpm.uncheck();
  await page.getByRole('button', { name: 'Save all changes' }).click();
  await page.evaluate(() => { window.failApply = null; });
  await expect(control).toBeEnabled();
  await control.click();
  await expect(control).toBeChecked();
});

test('permission-denied error shows actionable udev guidance and tucks OS error under Technical details', async ({ page }) => {
  const control = page.getByRole('switch');
  await page.evaluate(() => {
    window.failApply = 'Missing hardware permissions to write hwmon PWM fan controls. Live monitoring continues in read-only mode; install the 60-amd-fan-control.rules udev rule for hwmon PWM access and reload udev rules. Driver default fan settings restored.\n\nTechnical details: Writing manual mode to /sys/class/drm/card0/device/hwmon/hwmon0/pwm1_enable: Permission denied (os error 13)';
  });
  await control.click();
  await expect(control).not.toBeChecked();
  await expect(page.locator('#error-message')).toContainText('read-only');
  await expect(page.locator('#error-message')).toContainText('udev');
  await expect(page.locator('#error-message')).not.toContainText('os error 13');
  await page.getByText('Technical details', { exact: true }).click();
  await expect(page.locator('#error-detail-text')).toContainText('Permission denied (os error 13)');
});

for (const pkg of ['deb', 'rpm']) {
  test(`package-managed Linux install (.${pkg}) shows release package guidance instead of running in-place updater`, async ({ page }) => {
    await page.route('**/node_modules/.vite/deps/@tauri-apps_plugin-updater.js*', route => route.fulfill({
      contentType: 'text/javascript',
      body: 'export const check=async()=>{throw new Error("internal updater should not be called");};',
    }));
    await page.evaluate(bundleType => { window.bundleType = bundleType; }, pkg);
    await page.getByRole('button', { name: 'Check for updates' }).click();
    await expect(page.locator('#update-status')).toBeVisible();
    await expect(page.locator('#update-status')).toContainText(`.${pkg}`);
    await expect(page.locator('#update-status')).toContainText('release package');
    await expect(page.locator('#update-status')).not.toContainText('Could not check for updates');
    await expect(page.getByRole('button', { name: 'Check for updates' })).toBeEnabled();
  });
}

test('cancelling import confirmation keeps the unsaved draft and restores focus', async ({ page }) => {
  const importButton = page.getByRole('button', { name: 'Import settings…' });
  const speedField = page.getByRole('spinbutton', { name: 'Point 2, fan speed in percent', exact: true });
  await speedField.fill('45');

  await importButton.click();
  const confirmDialog = page.getByRole('dialog', { name: 'Replace unsaved changes?' });
  await expect(confirmDialog).toBeVisible();
  await expect(confirmDialog.getByRole('button', { name: 'Keep current draft' })).toBeFocused();
  await confirmDialog.getByRole('button', { name: 'Keep current draft' }).click();
  await expect(confirmDialog).toBeHidden();
  await expect(importButton).toBeFocused();

  await importButton.click();
  await expect(confirmDialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(confirmDialog).toBeHidden();
  await expect(importButton).toBeFocused();

  await expect(speedField).toHaveValue('45');
  expect(await page.evaluate(() => window.calls.includes('import_config'))).toBe(false);
});

test('exposes top-level landmarks, switch semantics, progress label, and dismiss focus return', async ({ page }) => {
  await expect(page.getByRole('banner')).toBeVisible();
  await expect(page.getByRole('main')).toBeVisible();
  await expect(page.getByRole('contentinfo')).toBeVisible();
  await expect(page.locator('#custom-control')).toHaveAttribute('switch', '');
  await expect(page.getByRole('switch', { name: 'Use custom fan curve' })).toBeVisible();

  await page.route('**/node_modules/.vite/deps/@tauri-apps_plugin-updater.js*', route => route.fulfill({
    contentType: 'text/javascript',
    body: 'export const check=async()=>({version:"0.1.0-alpha.9",body:"",downloadAndInstall:async(cb)=>{cb({event:"Started",data:{contentLength:100}});cb({event:"Progress",data:{chunkLength:50}});await new Promise(()=>{});}});',
  }));
  const updateButton = page.locator('#update-button');
  await updateButton.click();
  await expect(updateButton).toHaveText('Install v0.1.0-alpha.9');

  const dismissButton = page.getByRole('button', { name: 'Dismiss update message' });
  await dismissButton.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#update-status')).toBeHidden();
  await expect(updateButton).toBeFocused();

  await updateButton.click();
  await expect(page.getByRole('progressbar', { name: /Downloading the signed update/ })).toBeVisible();
});

test('synchronizes aria-invalid with user interaction on numeric thresholds', async ({ page }) => {
  const threshold = page.getByRole('spinbutton', { name: 'When curve speed is below' });
  await expect(threshold).toHaveAttribute('aria-invalid', 'false');
  await threshold.fill('10');
  await threshold.blur();
  await expect(threshold).toHaveAttribute('aria-invalid', 'true');
  await threshold.fill('25');
  await expect(threshold).toHaveAttribute('aria-invalid', 'false');
});
