// Hand-written, synthetic data only. Deliberately small and non-chronological.
// No files from ref-assets, profiles from real devices, or production credentials.
export function legacyFixture() {
  const row = (id, profileId, day, weight, reps, extra = {}) => ({
    id, profileId, day, equipmentId: 'eq-08', movementId: 'equipment:eq-08',
    mode: 'total', weight, reps, updatedAt: id, ...extra,
  })
  return {
    _schemaVersion: 1,
    profiles: [{ id: 'a', name: '测甲' }, { id: 'b', name: '测乙' }],
    movements: [{ id: 'custom:hold', name: '合成动作' }],
    sets: [
      row('z', 'a', '2001-03-03', 7.5, 4),
      row('x', 'b', '2001-03-03', 90, 2),
      row('a', 'a', '2001-03-03', 11, 3, { movementId: 'preset:chest-supported-row', note: '' }),
      row('earlier', 'a', '2001-03-01', 9, null),
      row('unweighted', 'b', '2001-03-03', null, 15, { equipmentId: '', mode: 'body', movementId: 'custom:hold' }),
      row('side', 'a', '2001-03-03', 15, 5, { perSide: true }),
    ],
    activities: [{ id: 'local-activity', profileId: 'a', note: 'synthetic' }],
    sports: [{ id: 's', profileId: 'b', day: '2001-03-03', sportName: '步行', duration: 11 }],
    bodyStats: [{ id: 'body:b:2001-03-03', profileId: 'b', day: '2001-03-03', weight: 60 }],
    correctionBackups: [{ id: 'local-correction', rows: [{ id: 'archived-row', weight: null }] }],
    plans: ['a', 'b'].map(profileId => ({
      id: 's:' + profileId, entryType: 'planScheme', profileId, active: true, name: '合成方案',
      source: 'fixture', days: {}, updatedAt: '2001-01-01T00:00:00.000Z',
    })),
    _tombstones: { gone: { kind: 'set', deleted: true, updatedAt: '2001-02-01T00:00:00.000Z' } },
  }
}
