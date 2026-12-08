const Report = require('../models/Report');
const { imagesOf } = require('../utils/reportImages');

// The first photo and the description. Candidates are already filtered to the same category, so a category
// label in the text would be shared by every pair and (measured) makes unrelated items look alike.
function embeddingInputs(report) {
  return { imageUrl: imagesOf(report)[0]?.url, text: report.description || undefined };
}

// Computes and caches the vectors of one report. Never throws: a failure just leaves the report
// "failed", and the matches endpoint retries. `contentRev` makes the write conditional, so vectors
// computed for an old photo or description can never overwrite the state of a newer edit.
async function embedReport(report, aiClient) {
  const rev = report.contentRev;
  const where = { _id: report._id, contentRev: rev };
  const { imageUrl, text } = embeddingInputs(report);
  try {
    if (!imageUrl && !text) {
      await Report.updateOne(where, { $set: { embedState: 'done' }, $unset: { imageEmbedding: '', textEmbedding: '' } });
      return true;
    }
    const { imageEmbedding, textEmbedding } = await aiClient.embed({ imageUrl, text });
    const $set = { embedState: 'done' };
    const $unset = {};
    if (imageEmbedding) $set.imageEmbedding = imageEmbedding; else $unset.imageEmbedding = '';
    if (textEmbedding) $set.textEmbedding = textEmbedding; else $unset.textEmbedding = '';
    await Report.updateOne(where, { $set, ...(Object.keys($unset).length && { $unset }) });
    return true;
  } catch (err) {
    console.error('Embedding failed for report', report._id.toString(), '-', err.message);
    await Report.updateOne(where, { $set: { embedState: 'failed' } }).catch(() => {});
    return false;
  }
}

module.exports = { embedReport, embeddingInputs };
