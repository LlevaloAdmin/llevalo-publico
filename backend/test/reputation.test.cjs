const assert = require('node:assert/strict');
const test = require('node:test');
const { calculateReputationRating, rankForRating } = require('../dist/utils/reputation.js');

test('assigns reputation levels from the average and keeps unrated users new', () => {
  assert.equal(rankForRating(5, 0), 'Nuevo');
  assert.equal(rankForRating(2.9, 1), 'Bronce');
  assert.equal(rankForRating(3, 5), 'Plata');
  assert.equal(rankForRating(4, 3), 'Oro');
  assert.equal(rankForRating(4.5, 2), 'Platino');
  assert.equal(rankForRating(4.8, 10), 'Diamante');
});

test('weights reviews at 80 percent and service reliability at 20 percent', () => {
  assert.equal(calculateReputationRating(4, 10, 80, 20), 4.13);
});

test('does not turn a single five-star review into a perfect score through service volume', () => {
  const rating = calculateReputationRating(5, 1, 1000, 0);
  assert.equal(rating, 4.66);
  assert.equal(rankForRating(rating, 1), 'Platino');
});

test('keeps unrated accounts in the new rank regardless of service count', () => {
  assert.equal(rankForRating(calculateReputationRating(0, 0, 20, 0), 0), 'Nuevo');
});

test('keeps reputation finite when an optional service count is missing', () => {
  assert.equal(Number.isFinite(calculateReputationRating(4.5, 2, 10, Number(undefined))), true);
});
