// The 98 Danish municipalities: code, name and a representative point (longitude, latitude) as DMI gives it for its
// municipality values. Static reference data from DMI's climate data (read 15.12.2026), not an answer cache.

export interface Municipality {
  readonly code: string;
  readonly name: string;
  readonly lon: number;
  readonly lat: number;
}

export const MUNICIPALITIES: readonly Municipality[] = [
  { code: '0101', name: 'København', lon: 12.4939, lat: 55.7041 },
  { code: '0147', name: 'Frederiksberg', lon: 12.5237, lat: 55.6794 },
  { code: '0151', name: 'Ballerup', lon: 12.3684, lat: 55.7278 },
  { code: '0153', name: 'Brøndby', lon: 12.4044, lat: 55.6450 },
  { code: '0155', name: 'Dragør', lon: 12.6502, lat: 55.5938 },
  { code: '0157', name: 'Gentofte', lon: 12.5507, lat: 55.7510 },
  { code: '0159', name: 'Gladsaxe', lon: 12.4762, lat: 55.7399 },
  { code: '0161', name: 'Glostrup', lon: 12.4092, lat: 55.6960 },
  { code: '0163', name: 'Herlev', lon: 12.4258, lat: 55.7414 },
  { code: '0165', name: 'Albertslund', lon: 12.3523, lat: 55.6850 },
  { code: '0167', name: 'Hvidovre', lon: 12.4685, lat: 55.6314 },
  { code: '0169', name: 'Høje-Taastrup', lon: 12.2578, lat: 55.6670 },
  { code: '0173', name: 'Lyngby-Taarbæk', lon: 12.5113, lat: 55.7832 },
  { code: '0175', name: 'Rødovre', lon: 12.4487, lat: 55.6818 },
  { code: '0183', name: 'Ishøj', lon: 12.3345, lat: 55.6224 },
  { code: '0185', name: 'Tårnby', lon: 12.5513, lat: 55.5951 },
  { code: '0187', name: 'Vallensbæk', lon: 12.3657, lat: 55.6385 },
  { code: '0190', name: 'Furesø', lon: 12.3712, lat: 55.7854 },
  { code: '0201', name: 'Allerød', lon: 12.3152, lat: 55.8519 },
  { code: '0210', name: 'Fredensborg', lon: 12.4471, lat: 55.9425 },
  { code: '0217', name: 'Helsingør', lon: 12.4817, lat: 56.0491 },
  { code: '0219', name: 'Hillerød', lon: 12.2595, lat: 55.9343 },
  { code: '0223', name: 'Hørsholm', lon: 12.5115, lat: 55.8888 },
  { code: '0230', name: 'Rudersdal', lon: 12.4757, lat: 55.8347 },
  { code: '0240', name: 'Egedal', lon: 12.2145, lat: 55.7861 },
  { code: '0250', name: 'Frederikssund', lon: 11.9728, lat: 55.7819 },
  { code: '0253', name: 'Greve', lon: 12.2457, lat: 55.5855 },
  { code: '0259', name: 'Køge', lon: 12.0725, lat: 55.4573 },
  { code: '0260', name: 'Halsnæs', lon: 12.0027, lat: 55.9957 },
  { code: '0265', name: 'Roskilde', lon: 12.1073, lat: 55.6224 },
  { code: '0269', name: 'Solrød', lon: 12.1791, lat: 55.5327 },
  { code: '0270', name: 'Gribskov', lon: 12.2864, lat: 56.0644 },
  { code: '0306', name: 'Odsherred', lon: 11.6007, lat: 55.8513 },
  { code: '0316', name: 'Holbæk', lon: 11.5459, lat: 55.6701 },
  { code: '0320', name: 'Faxe', lon: 12.0936, lat: 55.2739 },
  { code: '0326', name: 'Kalundborg', lon: 11.2290, lat: 55.6599 },
  { code: '0329', name: 'Ringsted', lon: 11.8151, lat: 55.4691 },
  { code: '0330', name: 'Slagelse', lon: 11.3452, lat: 55.3661 },
  { code: '0336', name: 'Stevns', lon: 12.3442, lat: 55.3252 },
  { code: '0340', name: 'Sorø', lon: 11.5593, lat: 55.5248 },
  { code: '0350', name: 'Lejre', lon: 11.9168, lat: 55.6054 },
  { code: '0360', name: 'Lolland', lon: 11.2989, lat: 54.8003 },
  { code: '0370', name: 'Næstved', lon: 11.6827, lat: 55.2953 },
  { code: '0376', name: 'Guldborgsund', lon: 11.9619, lat: 54.8237 },
  { code: '0390', name: 'Vordingborg', lon: 11.9738, lat: 55.0646 },
  { code: '0400', name: 'Bornholm', lon: 14.8837, lat: 55.1279 },
  { code: '0410', name: 'Middelfart', lon: 9.9079, lat: 55.4575 },
  { code: '0420', name: 'Assens', lon: 10.0412, lat: 55.3009 },
  { code: '0430', name: 'Faaborg-Midtfyn', lon: 10.3660, lat: 55.2125 },
  { code: '0440', name: 'Kerteminde', lon: 10.5712, lat: 55.3911 },
  { code: '0450', name: 'Nyborg', lon: 10.6782, lat: 55.2768 },
  { code: '0461', name: 'Odense', lon: 10.2985, lat: 55.3917 },
  { code: '0479', name: 'Svendborg', lon: 10.5233, lat: 55.0962 },
  { code: '0480', name: 'Nordfyns', lon: 10.1678, lat: 55.5060 },
  { code: '0482', name: 'Langeland', lon: 10.7087, lat: 54.8199 },
  { code: '0492', name: 'Ærø', lon: 10.3995, lat: 54.8559 },
  { code: '0510', name: 'Haderslev', lon: 9.2976, lat: 55.2446 },
  { code: '0530', name: 'Billund', lon: 9.0065, lat: 55.6977 },
  { code: '0540', name: 'Sønderborg', lon: 9.9483, lat: 54.9426 },
  { code: '0550', name: 'Tønder', lon: 8.8568, lat: 55.0444 },
  { code: '0561', name: 'Esbjerg', lon: 8.7209, lat: 55.4618 },
  { code: '0563', name: 'Fanø', lon: 8.4210, lat: 55.4061 },
  { code: '0573', name: 'Varde', lon: 8.6062, lat: 55.6869 },
  { code: '0575', name: 'Vejen', lon: 9.0502, lat: 55.4929 },
  { code: '0580', name: 'Aabenraa', lon: 9.2771, lat: 54.9586 },
  { code: '0607', name: 'Fredericia', lon: 9.6552, lat: 55.5644 },
  { code: '0615', name: 'Horsens', lon: 9.7992, lat: 55.9069 },
  { code: '0621', name: 'Kolding', lon: 9.4040, lat: 55.4263 },
  { code: '0630', name: 'Vejle', lon: 9.3640, lat: 55.6996 },
  { code: '0657', name: 'Herning', lon: 8.8942, lat: 56.2156 },
  { code: '0661', name: 'Holstebro', lon: 8.8285, lat: 56.4300 },
  { code: '0665', name: 'Lemvig', lon: 8.2887, lat: 56.4724 },
  { code: '0671', name: 'Struer', lon: 8.5761, lat: 56.4553 },
  { code: '0706', name: 'Syddjurs', lon: 10.5113, lat: 56.3575 },
  { code: '0707', name: 'Norddjurs', lon: 10.7585, lat: 56.4648 },
  { code: '0710', name: 'Favrskov', lon: 9.9178, lat: 56.2937 },
  { code: '0727', name: 'Odder', lon: 10.1460, lat: 55.9412 },
  { code: '0730', name: 'Randers', lon: 10.0898, lat: 56.5374 },
  { code: '0740', name: 'Silkeborg', lon: 9.5606, lat: 56.2090 },
  { code: '0741', name: 'Samsø', lon: 10.5861, lat: 55.8031 },
  { code: '0746', name: 'Skanderborg', lon: 9.8491, lat: 56.0871 },
  { code: '0751', name: 'Aarhus', lon: 10.1036, lat: 56.1551 },
  { code: '0756', name: 'Ikast-Brande', lon: 9.2311, lat: 56.1449 },
  { code: '0760', name: 'Ringkøbing-Skjern', lon: 8.5407, lat: 56.0224 },
  { code: '0766', name: 'Hedensted', lon: 9.8227, lat: 55.7378 },
  { code: '0773', name: 'Morsø', lon: 8.7078, lat: 56.7531 },
  { code: '0779', name: 'Skive', lon: 8.9133, lat: 56.6200 },
  { code: '0787', name: 'Thisted', lon: 8.4729, lat: 56.8937 },
  { code: '0791', name: 'Viborg', lon: 9.5498, lat: 56.4708 },
  { code: '0810', name: 'Brønderslev', lon: 10.2782, lat: 57.1799 },
  { code: '0813', name: 'Frederikshavn', lon: 10.4137, lat: 57.3232 },
  { code: '0820', name: 'Vesthimmerlands', lon: 9.3837, lat: 56.8154 },
  { code: '0825', name: 'Læsø', lon: 11.0080, lat: 57.2661 },
  { code: '0840', name: 'Rebild', lon: 9.7604, lat: 56.8690 },
  { code: '0846', name: 'Mariagerfjord', lon: 9.9256, lat: 56.7336 },
  { code: '0849', name: 'Jammerbugt', lon: 9.6220, lat: 57.1656 },
  { code: '0851', name: 'Aalborg', lon: 9.9971, lat: 56.9809 },
  { code: '0860', name: 'Hjørring', lon: 10.0779, lat: 57.4684 },
];

function fold(text: string): string {
  return text.normalize('NFC').toLowerCase().replace(/\s+kommune$/, '').replace(/[\s.-]+/g, ' ').trim();
}

/** A municipality by its four-digit code (with or without leading zero) or its name ("Vejle", "Vejle Kommune"). */
export function findMunicipality(value: string): Municipality | undefined {
  const text = value.trim();
  if (/^\d{3,4}$/.test(text)) {
    const code = text.padStart(4, '0');
    return MUNICIPALITIES.find(m => m.code === code);
  }
  const wanted = fold(text);
  return MUNICIPALITIES.find(m => fold(m.name) === wanted);
}

/** The municipality whose point is nearest to a position in Denmark (by plain distance; good enough at this scale). */
export function nearestMunicipality(lat: number, lon: number): Municipality {
  const scale = Math.cos((lat * Math.PI) / 180);
  let best = MUNICIPALITIES[0] as Municipality;
  let bestDistance = Infinity;
  for (const m of MUNICIPALITIES) {
    const distance = (m.lat - lat) ** 2 + ((m.lon - lon) * scale) ** 2;
    if (distance < bestDistance) {
      best = m;
      bestDistance = distance;
    }
  }
  return best;
}
