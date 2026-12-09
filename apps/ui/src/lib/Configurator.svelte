<script lang="ts" module>
  // One way a product can be configured, like a rug's color or its size. The plan shows a product's axes over it when
  // it is selected and in its card.
  export type ConfigChoice = {
    id: string;
    label: string;
    detail?: string | null;
    // Choices with pictures or colors show as swatches, the rest as a menu. A color wins over a picture.
    image?: string | null;
    color?: string | null;
    busy?: boolean;
    // Not sold with what the other axes have picked; picking it moves them to the closest combination that is.
    unavailable?: boolean;
  };
  export type ConfigAxis = {
    key: string;
    label: string;
    choices: ConfigChoice[];
    selected: string;
    pick: (id: string) => void;
    // Says where an unavailable choice is sold, like "in other colors".
    elsewhere?: string;
  };
  // A short list of plain choices reads at a glance as buttons; a long one is a menu.
  const MAX_CHIPS = 10;
</script>

<script lang="ts">
  let { axes, compact = false }: { axes: ConfigAxis[]; compact?: boolean } = $props();
</script>

<div class="config" class:compact>
  {#each axes as axis (axis.key)}
    {@const picked = axis.choices.find((c) => c.id === axis.selected)}
    {@const swatches = axis.choices.some((c) => c.image || c.color)}
    {@const title = (c: ConfigChoice) =>
      [c.label, c.detail, c.unavailable && axis.elsewhere].filter(Boolean).join(" · ")}
    {#if swatches || axis.choices.length <= MAX_CHIPS}
      <div class="axis">
        <span class="label">
          {axis.label}{#if picked}: <strong>{picked.label}</strong>{#if picked.detail}
              <span class="detail">· {picked.detail}</span>{/if}{/if}
        </span>
        <div class={swatches ? "swatches" : "chips"} role="radiogroup" aria-label={axis.label}>
          {#each axis.choices as choice (choice.id)}
            <button
              type="button"
              role="radio"
              aria-checked={choice.id === axis.selected}
              aria-label={choice.unavailable ? `${choice.label}, ${axis.elsewhere}` : choice.label}
              title={title(choice)}
              class:busy={choice.busy}
              class:unavailable={choice.unavailable}
              style:background={choice.color}
              onclick={() => choice.id !== axis.selected && axis.pick(choice.id)}
            >
              {#if swatches}{#if !choice.color && choice.image}<img
                    src={choice.image}
                    alt=""
                    loading="lazy"
                  />{/if}{:else}{choice.label}{/if}
            </button>
          {/each}
        </div>
      </div>
    {:else}
      <label class="axis menu">
        <span class="label">{axis.label}</span>
        <!-- A pick the product refuses leaves the menu showing what is still selected. -->
        <select
          value={axis.selected}
          onchange={(e) => {
            const id = e.currentTarget.value;
            e.currentTarget.value = axis.selected;
            axis.pick(id);
          }}
        >
          {#each axis.choices as choice (choice.id)}
            <option value={choice.id}>{title(choice)}</option>
          {/each}
        </select>
      </label>
    {/if}
  {/each}
</div>

<style>
  .config {
    display: grid;
    gap: 0.6rem;
  }

  .axis {
    display: grid;
    gap: 0.35rem;
    min-width: 0;
  }

  .menu {
    grid-template-columns: auto minmax(0, 1fr);
    align-items: center;
    gap: 0.5rem;
  }

  .label {
    color: var(--app-muted);
    font-size: 0.85rem;
  }

  .label strong {
    color: var(--app-text);
    font-weight: 600;
  }

  .detail {
    color: var(--app-muted);
  }

  select {
    min-width: 0;
    max-width: 100%;
  }

  .swatches {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
  }

  .swatches button {
    position: relative;
    width: 2.4rem;
    height: 2.4rem;
    padding: 0;
    overflow: hidden;
    border: 1px solid var(--app-border);
    border-radius: 0.35rem;
    background: var(--app-bg);
    cursor: pointer;
  }

  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 0.3rem;
  }

  .chips button {
    padding: 0.2rem 0.5rem;
    border: 1px solid var(--app-border);
    border-radius: 0.35rem;
    background: var(--app-bg);
    color: var(--app-text);
    font: inherit;
    font-size: 0.8rem;
    cursor: pointer;
  }

  .swatches button[aria-checked="true"],
  .chips button[aria-checked="true"] {
    outline: 2px solid var(--app-accent);
    outline-offset: 1px;
  }

  .swatches img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }

  /* Still clickable: a pick switches the other axes to a combination the store sells. */
  .swatches button.unavailable,
  .chips button.unavailable {
    opacity: 0.3;
  }

  .chips button.unavailable {
    text-decoration: line-through;
  }

  .swatches button.unavailable::before {
    content: "";
    position: absolute;
    inset: 0;
    z-index: 1;
    background: linear-gradient(
      to top right,
      transparent calc(50% - 1px),
      var(--app-text) 50%,
      transparent calc(50% + 1px)
    );
  }

  /* A look still being drawn shows its listing photo, dimmed, with a spinner. */
  .swatches button.busy img {
    opacity: 0.45;
  }

  .swatches button.busy::after {
    content: "";
    position: absolute;
    inset: 0;
    margin: auto;
    width: 0.9rem;
    height: 0.9rem;
    border: 2px solid var(--app-text);
    border-right-color: transparent;
    border-radius: 50%;
    animation: spin 0.9s linear infinite;
  }

  @keyframes spin {
    to {
      transform: rotate(1turn);
    }
  }

  .compact {
    gap: 0.45rem;
  }

  .compact .swatches,
  .compact .chips {
    max-width: min(17rem, calc(100vw - 3rem));
  }

  .compact .swatches button {
    width: 1.9rem;
    height: 1.9rem;
  }

  .compact .label {
    font-size: 0.8rem;
  }
</style>
