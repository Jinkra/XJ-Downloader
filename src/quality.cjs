// Resolution names users recognise: the short side decides, so a 2160×3840 portrait clip is still 4K.
function resolutionLabel(width, height) {
  const w = Number(width) || 0, h = Number(height) || 0;
  const short = w && h ? Math.min(w, h) : (h || w);
  if (!short) return '';
  if (short >= 4000) return `8K · ${short}p`;
  if (short >= 2000) return `4K · ${short}p`;
  if (short >= 1400) return `2K · ${short}p`;
  return `${short}p`;
}

module.exports = { resolutionLabel };
