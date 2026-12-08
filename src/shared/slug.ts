/**
 * Song ids: `title--artist` in lowercase with hyphens.
 *
 *   songId('24K Magic', 'Bruno Mars')        → '24k-magic--bruno-mars'
 *   songId('Señorita', 'Shawn Mendes & Camila Cabello')
 *                                            → 'senorita--shawn-mendes-and-camila-cabello'
 *
 * Only used to suggest an id for a new song. Once a song file exists its id
 * never changes, even if the title is corrected later, because the queue and
 * fixes files refer to it.
 */
export function slugify(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '') // drop accents: é → e
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’]/g, '') // don't → dont
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function songId(title: string, artist: string): string {
  return `${slugify(title)}--${slugify(artist)}`;
}
