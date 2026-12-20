import assert from 'node:assert/strict';
import test from 'node:test';
import { mapUrl, searchMaps } from '../src/map-search.js';

test('El nom exacte precedeix els prefixos i les coincidències parcials', () => {
  const maps = ['Sant Pere de Ribes', 'Ribes de Freser', 'Ribes'].map(name => ({ name }));
  assert.deepEqual(searchMaps(maps, 'RIBES'), [maps[2], maps[1], maps[0]]);
  assert.deepEqual(searchMaps(maps, 'inexistent'), []);
});

test('La cerca tolera accents, apòstrofs i paraules omeses', () => {
  const maps = [{ name: "l'Ametlla del Vallès" }, { name: 'Llívia' }];
  for (const query of ['L’AMETLLA', 'lametlla', 'ametlla valles']) {
    assert.deepEqual(searchMaps(maps, query), [maps[0]]);
  }
  assert.deepEqual(searchMaps(maps, 'llivia'), [maps[1]]);
});

test("Canviar de terme manté la làmina i descarta l'enquadrament anterior", () => {
  const from = 'https://example.org/?map=a&x=1&z=2&h=300#campanya';
  const target = mapUrl('b', from);
  assert.equal(target.href, 'https://example.org/?map=b#campanya');
  assert.equal(mapUrl(null, target).href, 'https://example.org/#campanya');
});

import {placeUrl,slug} from '../src/places.js';
import publicStyles from '../src/style-catalog.js';

test('Només es carreguen les quatre làmines visibles',()=>{
  assert.deepEqual(publicStyles.map(s=>s.id),['daurada','campanya','daurada-mati','posta-de-foc']);
});
test('La cerca recupera omissions, lletres transposades i variants multilingües',()=>{
  const maps=['Barcelona','Terrassa','Girona','Lleida','Sant Cugat del Vallès','Vielha e Mijaran','Naut Aran'].map(name=>({name}));
  for(const [text,i] of [['Barcelna',0],['Barcelnoa',0],['Terrasa',1],['Gérone',2],['Gerona',2],['Lerida',3],['Snt Cugat',4],['San Cugat',4],['Viella',5],['Alto Arán',6]]){
    assert.equal(searchMaps(maps,text)[0],maps[i],text);
  }
  assert.deepEqual(searchMaps(maps,'xyz'),[]);
});
test('Enllaç permanent amb càmera i làmina sense paràmetres de diagnòstic',()=>{
  assert.equal(slug("l'Hospitalet de Llobregat"),'l-hospitalet-de-llobregat');
  const link=placeUrl({id:'082055',name:'Sant Cugat del Vallès'},'https://example.org/?map=080193&quiet#campanya',{x:0,z:100,h:567.123});
  assert.equal(link.href,'https://example.org/catalunya/sant-cugat-del-valles?x=0&z=100&h=567.123#campanya');
  assert.equal(mapUrl(null,link).href,'https://example.org/#campanya');
});
