// Mise en forme des prix et des variations (bandeau des prix, Mon compte, tableau du Marché, Projets).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pct, price } from '../js/format.js';

const plain = s => s.replace(/<[^>]+>/g, '').replace(/[  ]/g, ' ');

test('prix : jamais « 0,0000 » pour un tout petit prix', () => {
  assert.equal(plain(price(84000)), '84 000');
  assert.equal(plain(price(2.5)), '2,50');
  assert.equal(plain(price(0.09)), '0,0900');
  assert.equal(plain(price(0.00042)), '0,0004200');
  assert.equal(plain(price(0.0000123)), '0,00001230');
  assert.equal(price(null), '—');
});

test('variation : au-delà de +1 000 %, le prix est multiplié par 1 + r/100', () => {
  assert.equal(plain(pct(15)), '×16'); // +1 500 % : le prix est multiplié par 16
  assert.equal(plain(pct(0.189)), '+19 %');
  assert.equal(plain(pct(18.9, false)), '+19 %'); // projets : valeur déjà en %
  assert.equal(plain(pct(-0.0904)), '-9,0 %');
});
