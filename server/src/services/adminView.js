const Claim = require('../models/Claim');
const Flag = require('../models/Flag');
const Report = require('../models/Report');
const User = require('../models/User');
const Venue = require('../models/Venue');
const { candidateView } = require('./matchView');
const { imageFields } = require('../utils/reportImages');

// What a venue admin may see. Deliberately never included: email addresses, password hashes, the other
// venues' data. Private item details appear ONLY in the claim review (buildClaimDetail).

async function namesById(ids) {
  const unique = [...new Set(ids.filter(Boolean).map(String))];
  const users = await User.find({ _id: { $in: unique } }).select('name');
  return new Map(users.map((u) => [u._id.toString(), u.name]));
}

function reportRow(report, venue, ownerName, openFlags = 0) {
  const area = venue && report.location?.areaId ? venue.areas.id(report.location.areaId) : null;
  const zone = area && report.location?.zoneId ? area.zones.id(report.location.zoneId) : null;
  const c = report.location?.coordinates;
  return {
    id: report._id.toString(),
    kind: report.kind,
    category: report.category,
    description: report.description || '',
    ...imageFields(report),
    status: report.status,
    removedByAdmin: report.removedByAdmin === true,
    occurredAt: report.occurredAt.toISOString(),
    createdAt: report.createdAt.toISOString(),
    owner: { id: report.userId.toString(), name: ownerName ?? 'Unknown' },
    location: {
      areaName: area ? area.name : null,
      zoneName: zone ? zone.name : null,
      landmark: report.location?.landmark || '',
      coordinates: c ? { lat: c.lat, lng: c.lng } : null,
    },
    openFlags,
  };
}

async function claimantHistory(claimantId, venueId) {
  const rows = await Claim.aggregate([
    { $match: { claimantId, venueId } },
    { $group: { _id: '$status', n: { $sum: 1 } } },
  ]);
  const by = Object.fromEntries(rows.map((r) => [r._id, r.n]));
  return {
    total: rows.reduce((sum, r) => sum + r.n, 0),
    verified: by.verified || 0,
    rejected: by.rejected || 0,
    withdrawn: by.withdrawn || 0,
  };
}

// The full picture for deciding a claim. Returns null when the claim is not in this venue.
async function buildClaimDetail(claimId, venueId) {
  const claim = await Claim.findOne({ _id: claimId, venueId }).select('+evaluations +decision');
  if (!claim) return null;
  const [found, lost, venue, history] = await Promise.all([
    Report.findOne({ _id: claim.foundReportId, venueId }).select('+privateDetails'),
    Report.findOne({ _id: claim.lostReportId, venueId }),
    Venue.findById(venueId),
    claimantHistory(claim.claimantId, venueId),
  ]);
  const names = await namesById([claim.claimantId, claim.finderId, claim.decision?.by]);
  const latest = claim.evaluations.at(-1);
  return {
    id: claim._id.toString(),
    status: claim.status,
    createdAt: claim.createdAt.toISOString(),
    updatedAt: claim.updatedAt.toISOString(),
    claimant: { id: claim.claimantId.toString(), name: names.get(claim.claimantId.toString()) ?? 'Unknown', history },
    finder: { id: claim.finderId.toString(), name: names.get(claim.finderId.toString()) ?? 'Unknown' },
    foundReport: found ? { ...candidateView(found, venue), privateDetails: found.privateDetails || '' } : null,
    lostReport: lost ? candidateView(lost, venue) : null,
    rounds: claim.rounds.map((r) => ({ kind: r.kind, questions: [...r.questions], answers: r.answers ? [...r.answers] : null })),
    aiAssessment: latest
      ? {
          outcome: latest.outcome,
          reason: latest.reason || null,
          model: latest.model || null,
          facts: latest.facts.map((f) => ({ text: f.text, status: f.status, quote: f.quote || null })),
        }
      : null,
    infoRequestsLeft: 2 - claim.adminInfoRequests,
    decision: claim.decision
      ? { outcome: claim.decision.outcome, note: claim.decision.note || '', at: claim.decision.at.toISOString(), by: names.get(claim.decision.by.toString()) ?? 'Unknown' }
      : null,
  };
}

async function openFlagCounts(reportIds) {
  if (reportIds.length === 0) return new Map();
  const rows = await Flag.aggregate([{ $match: { reportId: { $in: reportIds }, status: 'open' } }, { $group: { _id: '$reportId', n: { $sum: 1 } } }]);
  return new Map(rows.map((r) => [r._id.toString(), r.n]));
}

module.exports = { namesById, reportRow, buildClaimDetail, openFlagCounts, claimantHistory };
