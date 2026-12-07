/* eslint-disable no-unused-vars -- classic renderer globals used by sheets.js and models.js */
// Which models the first-run setup picks for this PC. Pure: the same numbers always give the same answer.
//
// Inputs: vramGB (the graphics card's OWN memory; null when there is none, when it is unknown, or when the GPU
// shares system memory) and ramGB. Windows keeps roughly 1 GB of the card for the desktop, so everything below
// works on usable = vramGB - 1. A card reports a little under its nominal size (an 8 GB card shows 8188 MiB),
// hence the rounding to 0.1 GB first.
//
// Translation thresholds sit just under each Hy-MT3 model's recommended VRAM in local-translator.js (30B Q4 24 GB,
// 30B IQ2 16 GB, 7B Q8 12 GB, 7B Q6 8 GB, 7B Q4 6 GB) once the desktop's 1 GB is subtracted. A 6 GB card has about
// 5 GB usable, so it stays on 1.8B Q4: 7B Q4 plus the desktop is what stalled a 6 GB card in testing.
// Speech: large-v3-turbo wants about 2 GB of video memory.
const DESKTOP_HEADROOM_GB = 1;

function usableVramGB(vramGB) {
  if (!(vramGB > 0)) return 0;
  return Math.max(0, Math.round(vramGB * 10) / 10 - DESKTOP_HEADROOM_GB);
}

function recommendSpeechModel({ vramGB, ramGB }) {
  if (usableVramGB(vramGB) >= 2) return { id: 'whisper-large-v3-turbo', reason: 'frReasonSpeechGpu' };
  if (ramGB != null && ramGB < 8) return { id: 'whisper-base', reason: 'frReasonSpeechLowRam' };
  return { id: 'whisper-small', reason: 'frReasonSpeechCpu' };
}

const TRANSLATION_TIERS = [
  { minUsable: 34, id: 'hy-mt-mt3-30b-q8' },
  { minUsable: 22, id: 'hy-mt-mt3-30b-q4' },
  { minUsable: 14, id: 'hy-mt-mt3-30b-iq2' },
  { minUsable: 10, id: 'hy-mt-mt3-7b-q8' },
  { minUsable: 7, id: 'hy-mt-mt3-7b-q6' },
  { minUsable: 5.5, id: 'hy-mt-mt3-7b-q4' },
];

function recommendTranslationModel({ vramGB }) {
  const usable = usableVramGB(vramGB);
  const tier = TRANSLATION_TIERS.find((t) => usable >= t.minUsable);
  return tier ? { id: tier.id, reason: 'frReasonTrBig' } : { id: 'hy-mt-mt3-1.8b', reason: 'frReasonTrDefault' };
}

// How a model fits this PC, judged on usable graphics memory first (the same numbers the recommendation uses):
//   'good'  - it fits in the card's memory (or it is small enough to run well on the CPU),
//   'slow'  - the card is short but RAM can hold it (part of it runs on the CPU): it works, slowly,
//   'tight' - like 'slow', but the file is so large against the RAM that it only runs with other programs closed
//             (measured: 30B Q8, 32.8 GB, left 2.3 GB of 62 GB free; 30B Q4, 19.5 GB, left 9 GB),
//   'short' - neither: this PC does not have enough.
// needRamGB is the model's recommended RAM; needVramGB its recommended video memory (0 for "any"); sizeGB the file.
const FIT_USABLE_GB = {
  'hy-mt-mt3-30b-q8': 34,
  'hy-mt-mt3-30b-q4': 22,
  'hy-mt-mt3-30b-iq2': 14,
  'hy-mt-mt3-7b-q8': 10,
  'hy-mt-mt3-7b-q6': 7,
  'hy-mt-mt3-7b-q4': 5.5,
  'hy-mt-mt3-1.8b-q8': 3.5,
  'hy-mt-mt3-1.8b': 1.5,
};

const TIGHT_RAM_SHARE = 0.45; // a file over this share of the RAM squeezes everything else out while it runs

// usableGB / freeRamGB: what is free right now when known (other programs subtracted); without them the card's
// memory less the desktop's 1 GB, and a share of the whole RAM, are the estimate.
function judgeModelFit({ id, vramGB, ramGB, needVramGB, needRamGB, sizeGB = 0, usableGB, freeRamGB }) {
  const needVram = FIT_USABLE_GB[id] ?? needVramGB ?? 0;
  const ramOk = ramGB == null || ramGB >= needRamGB * 0.9;
  if (!ramOk) return 'short';
  const usable = usableGB ?? usableVramGB(vramGB);
  // Small models run well on the CPU alone.
  if (needVram <= 1 || usable >= needVram) return 'good';
  const spillGB = sizeGB + 1 - usable;
  if (freeRamGB != null ? spillGB > freeRamGB : ramGB != null && sizeGB > ramGB * TIGHT_RAM_SHARE) return 'tight';
  return 'slow';
}

function recommendModels(hardware) {
  return { speech: recommendSpeechModel(hardware), translation: recommendTranslationModel(hardware) };
}
