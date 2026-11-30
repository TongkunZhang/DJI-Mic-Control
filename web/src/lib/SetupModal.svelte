<script>
  import { udevHelp } from "./usb.js";

  // `os` picks which platform's instructions to lead with; `busy` means the
  // receiver opened but its control interface is held by another program.
  let { os = "other", busy = false, failure = null, onretry, onclose } = $props();

  const help = udevHelp();
  let copied = $state(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(help.rule);
      copied = true;
      setTimeout(() => (copied = false), 1500);
    } catch {
      copied = false;
    }
  }
</script>

<div class="overlay" onclick={onclose} role="presentation">
  <div class="modal" onclick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
    <header>
      <h2>Enable USB access</h2>
      <button class="x" onclick={onclose} aria-label="Close">×</button>
    </header>

    {#if failure}
      <p class="error"><code>{failure}</code></p>
    {/if}

    {#if busy}
      <p class="lead">
        The receiver's control interface is in use by another program. Quit the
        DJI Mic Control desktop app, the <code>djimic</code> CLI, or any other tab
        using the receiver, then retry.
      </p>
    {/if}

    {#if os === "linux"}
      <p class="lead">
        On Linux, Chrome needs a udev rule granting your user access to the
        receiver.
      </p>
      <ol class="steps">
        {#each help.steps as step}<li>{step}</li>{/each}
      </ol>
      <div class="rule">
        <div class="rule-head">
          <code>{help.file}</code>
          <button class="copy" onclick={copy}>{copied ? "Copied" : "Copy rule"}</button>
        </div>
        <pre>{help.rule}</pre>
      </div>
    {:else if os === "windows"}
      <p class="lead">
        On Windows, WebUSB can only open an interface bound to the WinUSB driver.
      </p>
      <ol class="steps">
        <li>Download and run <a href="https://zadig.akeo.ie/" target="_blank" rel="noreferrer">Zadig</a>.</li>
        <li>Options → List All Devices, then pick the receiver's <b>Interface 6</b>.</li>
        <li>Choose <b>WinUSB</b> and click Replace Driver. Leave the audio interfaces alone.</li>
        <li>Unplug and replug the receiver, then click Retry.</li>
      </ol>
    {:else if !busy}
      <p class="lead">
        Make sure no other program is using the receiver, then unplug and replug
        it and retry.
      </p>
    {/if}

    <div class="actions">
      <button class="cta" onclick={onretry}>Retry</button>
    </div>
  </div>
</div>

<style>
  .overlay {
    position: fixed;
    inset: 0;
    background: rgba(8, 10, 14, 0.5);
    display: grid;
    place-items: center;
    padding: 24px;
    z-index: 50;
  }
  .modal {
    width: min(560px, 100%);
    max-height: 90vh;
    overflow-y: auto;
    background: var(--bg-panel);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    box-shadow: var(--shadow);
    padding: 20px 22px 22px;
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  h2 {
    margin: 0;
    font-size: 17px;
  }
  .x {
    border: none;
    background: transparent;
    color: var(--text-dim);
    font-size: 22px;
    line-height: 1;
  }
  .lead {
    color: var(--text-dim);
    line-height: 1.5;
  }
  .error code {
    display: block;
    padding: 8px 10px;
    border-radius: var(--radius-sm);
    background: color-mix(in srgb, var(--danger) 12%, var(--bg));
    color: var(--text);
    font-size: 12px;
    overflow-wrap: anywhere;
  }
  .steps {
    margin: 4px 0 16px;
    padding-left: 20px;
    line-height: 1.7;
  }
  a {
    color: var(--accent);
  }
  .rule {
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    overflow: hidden;
    background: var(--bg);
  }
  .rule-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 8px 10px;
    border-bottom: 1px solid var(--border);
  }
  .rule-head code {
    font-size: 12px;
    color: var(--text-dim);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .copy {
    flex: 0 0 auto;
    border: 1px solid var(--border-strong);
    background: var(--bg-panel);
    color: var(--text);
    border-radius: 6px;
    padding: 4px 10px;
    font-size: 12px;
  }
  pre {
    margin: 0;
    padding: 12px;
    overflow-x: auto;
    font-size: 12px;
    line-height: 1.5;
    white-space: pre;
  }
  .actions {
    margin-top: 18px;
    display: flex;
    justify-content: flex-end;
  }
  .cta {
    border: 1px solid var(--accent);
    background: var(--accent);
    color: var(--accent-contrast);
    padding: 8px 16px;
    border-radius: var(--radius-sm);
    font-weight: 600;
  }
  code {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  }
</style>
