<script lang="ts">
  // Routes: the home page is the host (the laptop); #/host still works.
  // #/join/<code>/<laptop id> is a phone, #/workbench is for adding songs.
  import { createRouter } from './shared/route.svelte.ts';

  const router = createRouter();
  // Loaded only when needed: phones never download the laptop's code, and the other way round.
  const loadHost = () => import('./host/Host.svelte');
  const loadGuest = () => import('./guest/Guest.svelte');
  const loadWorkbench = () => import('./workbench/Workbench.svelte');
</script>

{#if router.current.name === 'workbench'}
  {#await loadWorkbench() then { default: Workbench }}
    <Workbench />
  {/await}
{:else if router.current.name === 'join'}
  {@const join = router.current}
  {#await loadGuest() then { default: Guest }}
    {#key join.code + (join.hostId ?? '')}
      <Guest code={join.code} hostId={join.hostId} />
    {/key}
  {/await}
{:else}
  {#await loadHost() then { default: Host }}
    <Host />
  {/await}
{/if}
