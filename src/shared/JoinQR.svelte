<script lang="ts">
  // A QR code for the join link, drawn as SVG: dark on white so any phone
  // camera reads it, with a quiet margin.
  import QRCode from 'qrcode';

  interface Props {
    url: string;
    /** CSS size, e.g. "12rem" or "min(30vh, 20rem)". */
    size?: string;
  }
  let { url, size = '10rem' }: Props = $props();

  let svg = $state('');
  $effect(() => {
    const target = url;
    QRCode.toString(target, { type: 'svg', margin: 2, errorCorrectionLevel: 'M', color: { dark: '#000000', light: '#ffffff' } })
      .then((out) => {
        if (target === url) svg = out;
      })
      .catch(() => (svg = ''));
  });
</script>

<div class="qr" style:width={size} style:height={size} role="img" aria-label="QR code to join the party">
  {@html svg}
</div>

<style>
  .qr {
    background: #fff;
    border-radius: 0.5rem;
    overflow: hidden;
    flex: none;
  }
  .qr :global(svg) {
    width: 100%;
    height: 100%;
    display: block;
  }
</style>
