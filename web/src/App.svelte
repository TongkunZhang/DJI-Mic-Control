<script>
  import Sidebar from "./lib/Sidebar.svelte";
  import DevicePanel from "./lib/DevicePanel.svelte";
  import SetupModal from "./lib/SetupModal.svelte";
  import { DeviceManager, supported, currentOs } from "./lib/usb.js";

  const mgr = new DeviceManager();
  const os = currentOs();
  const secure = window.isSecureContext;

  let snap = $state(null);
  let selected = $state(null);
  // Distinguishes "nothing selected yet" (auto-select the first device once
  // one shows up) from "the user deliberately cleared the selection".
  let userDeselected = $state(false);
  let sidebarOpen = $state(window.innerWidth > 720);
  let pending = $state({});
  let optimistic = $state({}); // values shown immediately, before the device confirms
  // Per-TX-targeted settings (currently just Voice Tone), keyed by 0-based TX index.
  let pendingTx = $state({});
  let optimisticVoiceTone = $state({});
  let view = $state("compact");
  let error = $state(null);
  let showSetup = $state(false);

  const devices = $derived(snap?.devices ?? []);
  const selectedDevice = $derived(devices.find((d) => d.id === selected) ?? null);
  const rawStatus = $derived(selectedDevice ? snap?.status ?? null : null);
  const values = $derived({ ...(rawStatus?.settings ?? {}), ...optimistic });
  const status = $derived(
    rawStatus && {
      ...rawStatus,
      tx: rawStatus.tx.map((t, i) =>
        t && optimisticVoiceTone[i] !== undefined ? { ...t, voice_tone: optimisticVoiceTone[i] } : t,
      ),
    },
  );
  const probe = $derived(snap?.probe ?? null);
  const accessIssue = $derived(!!probe && probe.present > probe.accessible);

  function refresh() {
    const next = mgr.snapshot(selected);
    snap = next;
    if (!selected && !userDeselected && next.devices.length > 0) {
      selected = next.devices[0].id;
    }
    if (selected && !next.devices.some((d) => d.id === selected)) {
      selected = next.devices[0]?.id ?? null;
    }
    // Retire optimistic values the device has now confirmed.
    const confirmed = next.status?.settings ?? {};
    const remaining = { ...optimistic };
    let changed = false;
    for (const k of Object.keys(remaining)) {
      if (confirmed[k] === remaining[k]) {
        delete remaining[k];
        changed = true;
      }
    }
    if (changed) optimistic = remaining;

    const confirmedTx = next.status?.tx ?? [];
    const remainingTx = { ...optimisticVoiceTone };
    let changedTx = false;
    for (const k of Object.keys(remainingTx)) {
      if (confirmedTx[k]?.voice_tone === remainingTx[k]) {
        delete remainingTx[k];
        changedTx = true;
      }
    }
    if (changedTx) optimisticVoiceTone = remainingTx;
  }

  function select(id) {
    selected = id;
    userDeselected = id === null;
    if (id && window.innerWidth <= 720) sidebarOpen = false;
    refresh();
  }

  async function addDevice() {
    error = null;
    try {
      const id = await mgr.request();
      if (id) select(id);
    } catch (e) {
      error = String(e?.message ?? e);
      showSetup = true;
    }
    refresh();
  }

  async function retry() {
    await mgr.retry();
    refresh();
    if (!(mgr.probe().present > mgr.probe().accessible)) showSetup = false;
  }

  async function forget() {
    if (!selected) return;
    await mgr.forget(selected);
    selected = null;
    refresh();
  }

  async function change(settingId, value) {
    if (!selected) return;
    optimistic = { ...optimistic, [settingId]: value };
    pending = { ...pending, [settingId]: true };
    error = null;
    try {
      await mgr.set(selected, settingId, value);
      refresh();
    } catch (e) {
      error = String(e?.message ?? e);
      const { [settingId]: _drop, ...rest } = optimistic;
      optimistic = rest;
    } finally {
      const { [settingId]: _p, ...rest } = pending;
      pending = rest;
    }
  }

  async function changeTx(tx, settingId, value) {
    if (!selected) return;
    if (settingId === "voice-tone") {
      optimisticVoiceTone = { ...optimisticVoiceTone, [tx]: value };
    }
    pendingTx = { ...pendingTx, [tx]: true };
    error = null;
    try {
      await mgr.set(selected, settingId, value, tx);
      refresh();
    } catch (e) {
      error = String(e?.message ?? e);
      const { [tx]: _drop, ...rest } = optimisticVoiceTone;
      optimisticVoiceTone = rest;
    } finally {
      const { [tx]: _p, ...rest } = pendingTx;
      pendingTx = rest;
    }
  }

  $effect(() => {
    mgr.init().then(refresh);
    refresh();
    const timer = setInterval(refresh, 150);
    return () => clearInterval(timer);
  });
</script>

<div class="app">
  <div class="topbar">
    <button class="icon-btn" onclick={() => (sidebarOpen = !sidebarOpen)} aria-label="Toggle devices">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
        <path d="M3.5 6h17M3.5 12h17M3.5 18h17" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
      </svg>
    </button>
    <span class="brand">DJI Mic Control</span>
    <div class="fill"></div>
    {#if selectedDevice}
      <button class="text-btn" onclick={forget} title="Disconnect and revoke this site's access to the receiver">
        Forget
      </button>
    {/if}
    {#if supported && secure}
      <button class="text-btn primary" onclick={addDevice}>Connect</button>
    {/if}
  </div>

  {#if !supported}
    <div class="banner err" role="alert">
      This browser doesn't support WebUSB. Open this page in a desktop Chromium browser
      (Chrome, Edge, Opera, Brave…).
    </div>
  {:else if !secure}
    <div class="banner err" role="alert">
      WebUSB needs a secure context — open this page over https:// or from http://localhost.
    </div>
  {:else if accessIssue}
    <button class="banner" onclick={() => (showSetup = true)}>
      A microphone is authorized but can't be opened — click for help.
    </button>
  {/if}

  {#if error}
    <div class="banner err" role="alert">{error}</div>
  {/if}

  <div class="body">
    <div class="sidebar-wrap" class:open={sidebarOpen}>
      <Sidebar {devices} {selected} onselect={select} onadd={supported && secure ? addDevice : null} />
    </div>

    <main class="main">
      {#if selectedDevice && status}
        <DevicePanel
          device={selectedDevice}
          {status}
          settings={snap.settings}
          {values}
          {pending}
          {pendingTx}
          {view}
          onchange={change}
          onchangeTx={changeTx}
          onview={(v) => (view = v)}
        />
      {:else}
        <div class="placeholder">
          <div class="ph-card">
            {#if !supported}
              <h2>WebUSB unavailable</h2>
              <p>Use a desktop Chromium-based browser to control your microphone.</p>
            {:else if accessIssue}
              <h2>Permission needed</h2>
              <p>A supported microphone is authorized but can't be opened.</p>
              <button class="cta" onclick={() => (showSetup = true)}>Show setup instructions</button>
            {:else if devices.length > 0}
              <h2>No device selected</h2>
              <p>Choose a device from the sidebar.</p>
            {:else}
              <h2>No microphone connected</h2>
              <p>
                Plug a DJI Mic Mini receiver into this computer over USB, then click
                Connect and pick it from the list.
              </p>
              <button class="cta" onclick={addDevice} disabled={!secure}>Connect receiver</button>
              <p class="hint">Runs entirely in your browser — nothing to install.</p>
            {/if}
          </div>
        </div>
      {/if}
    </main>
  </div>
</div>

{#if showSetup}
  <SetupModal
    {os}
    busy={!!probe?.busy}
    failure={probe?.failure ?? error}
    onretry={retry}
    onclose={() => (showSetup = false)}
  />
{/if}

<style>
  .app {
    height: 100%;
    display: flex;
    flex-direction: column;
  }
  .topbar {
    position: relative;
    flex: 0 0 auto;
    height: 40px;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 0 10px 0 6px;
    background: var(--bg-panel);
    border-bottom: 1px solid var(--border);
    user-select: none;
  }
  .fill {
    flex: 1 1 auto;
  }
  .icon-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;
    padding: 0;
    line-height: 0;
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-dim);
  }
  .icon-btn:hover {
    background: var(--bg-elev);
    color: var(--text);
  }
  .icon-btn svg {
    display: block;
  }
  .brand {
    font-weight: 600;
    font-size: 14px;
    letter-spacing: 0.01em;
    color: var(--text);
    white-space: nowrap;
  }
  .text-btn {
    border: 1px solid var(--border);
    background: transparent;
    color: var(--text-dim);
    padding: 4px 12px;
    border-radius: var(--radius-sm);
    font-size: 12px;
    font-weight: 600;
  }
  .text-btn:hover {
    color: var(--text);
    background: var(--bg-elev);
  }
  .text-btn.primary {
    border-color: var(--accent);
    background: var(--accent);
    color: var(--accent-contrast);
  }
  .banner {
    flex: 0 0 auto;
    text-align: left;
    border: none;
    padding: 10px 16px;
    background: color-mix(in srgb, var(--warn) 16%, var(--bg-panel));
    color: var(--text);
    border-bottom: 1px solid color-mix(in srgb, var(--warn) 40%, transparent);
    font-size: 13px;
  }
  .banner.err {
    background: color-mix(in srgb, var(--danger) 16%, var(--bg-panel));
    border-bottom-color: color-mix(in srgb, var(--danger) 40%, transparent);
  }
  .body {
    flex: 1 1 auto;
    display: flex;
    min-height: 0;
  }
  .sidebar-wrap {
    flex: 0 0 auto;
    width: 260px;
    overflow: hidden;
    border-right: 1px solid var(--border);
    transition: width 0.22s ease, border-color 0.22s ease;
  }
  .sidebar-wrap:not(.open) {
    width: 0;
    border-right-color: transparent;
  }
  .main {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
  }
  .placeholder {
    flex: 1 1 auto;
    display: grid;
    place-items: center;
    padding: 24px 16px;
  }
  .ph-card {
    text-align: center;
    max-width: 360px;
    color: var(--text-dim);
  }
  .ph-card h2 {
    margin: 0 0 8px;
    color: var(--text);
    font-size: 18px;
  }
  .ph-card p {
    margin: 0 0 16px;
    line-height: 1.5;
  }
  .ph-card .hint {
    margin-top: 14px;
    font-size: 12px;
    color: var(--text-faint);
  }
  .cta {
    border: 1px solid var(--accent);
    background: var(--accent);
    color: var(--accent-contrast);
    padding: 8px 16px;
    border-radius: var(--radius-sm);
    font-weight: 600;
  }
  .cta:disabled {
    opacity: 0.5;
  }
  /* On a phone-width screen the open sidebar overlays the panel. */
  @media (max-width: 720px) {
    .body {
      position: relative;
    }
    .sidebar-wrap {
      position: absolute;
      z-index: 10;
      top: 0;
      bottom: 0;
      left: 0;
      box-shadow: var(--shadow);
    }
    .sidebar-wrap:not(.open) {
      box-shadow: none;
    }
  }
</style>
