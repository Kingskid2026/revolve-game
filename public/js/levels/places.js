// Where things are. Named boxes in the world, in metres, that a level file hangs an area on.
// Numbers come from shared/level.js, so a place stays on its deck if the deck moves. A place is
// { name, min, max, soft }, and soft is how many metres its edge takes to fade out sideways. Up
// and down it fades faster, or one floor would leak into the next.
import { DECKS, TIER_H, TIERS, tierHalf } from '/shared/level.js';

const box = (name, min, max, soft = 5, softY = 1.5) => ({ name, min, max, soft, softY });
const deck = Object.fromEntries(DECKS.map((d) => [d.name, d]));
// A deck: its boards, its rail, the air over them and the top of its shaft.
const onDeck = (name, d, below = 9, above = 13) => box(name, [d.x - d.half - 9, d.y - below, d.z - d.half - 9], [d.x + d.half + 9, d.y + above, d.z + d.half + 9], 6, 3);
// A deck's shaft, from the street up to where the deck takes over.
const shaft = (name, d, from, to) => box(name, [d.x - 7, from, d.z - 7], [d.x + 7, to, d.z + 7], 4, 5);
// One floor of the spire, all the way round it.
const floor = (name, i) => box(name, [-tierHalf(i) - 5, i * TIER_H - 1, -tierHalf(i) - 5], [tierHalf(i) + 5, (i + 1) * TIER_H - 1, tierHalf(i) + 5], 2.5, 1.5);

export const PLACES = {
  // ---- Neon Shrine: the street and the Eaves ----
  startStreet: box('Start of the street', [-22, -2, 58], [24, 26, 96], 7, 5),
  firstSquare: box('First square', [-24, -2, 28], [24, 22, 58], 6, 5),
  greatGate: box('The great gate', [-16, -2, 12], [16, 12, 28], 4, 2),
  backStreets: box('Back streets', [-70, -2, -70], [70, 16, 8], 12, 6),
  blueRoofs: box('Roofs over the street', [-60, 20, 40], [60, 52, 110], 12, 6),
  pipeRow: floor('Pipe row', 1),
  lodgingRow: floor('Lodging row', 2),
  templeQuarter: floor('Temple quarter', 3),
  lanternFloor: floor('Lantern floor', 4),
  // ---- Lantern Steps: the decks and the spire under the cloud ----
  marketGallery: floor('Market gallery', 5),
  paperRow: floor('Paper row', 6),
  cableYard: floor('Cable yard', 7),
  highTemple: floor('High temple', 8),
  marketDeck: onDeck('Market deck', deck.A),
  neonShrine: onDeck('Neon shrine deck', deck.B),
  yardDeck: onDeck('Cable yard deck', deck.C),
  teahouse: onDeck('Teahouse', deck.F),
  templeDeck: onDeck('High temple deck', deck.D),
  marketShaft: shaft('Market shaft', deck.A, 8, 48),
  shrineShaft: shaft('Shrine shaft', deck.B, 8, 56),
  underCloud: box('Under the cloud', [-125, 88, -125], [125, 104, 125], 12, 5),
  // ---- Open Sky ----
  cloudDeck: onDeck('Cloud deck', deck.E, 7, 11),
  breakthrough: floor('Above the cloud', 9),
  moonTerrace: floor('Moon terrace', 10),
  windFloor: floor('Wind floor', 11),
  coilRing: box('Coil ring', [-40, 138, -40], [40, 156, 40], 6, 3),
  crown: floor('The crown', 13),
  summit: box('The summit', [-16, (TIERS - 1) * TIER_H - 1, -16], [16, (TIERS - 1) * TIER_H + 22, 16], 4, 2),
};
