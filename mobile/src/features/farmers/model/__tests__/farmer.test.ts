import { resolveFarm, resolveFarms, type Farmer } from '../farmer';

describe('resolveFarm / resolveFarms with an incomplete record', () => {
  /*
   * Both functions indexed straight into `farms` and `farmProfiles` —
   * `farmer.farms[0]` and `farmer.farmProfiles.find(...)` — on an argument
   * typed `Farmer | null` and then trusted past the null check.
   *
   * The normaliser fills both on every response it handles, so this never
   * fired in the app. It fired the moment a Farmer reached the list from
   * anywhere else: a record cached by an older build, a fixture, a preview.
   * The cost of being wrong is the entire farmers list throwing on render,
   * which is a steep price for a missing key, and the guard is free.
   */
  const bare = { id: 'f1', fullName: 'Ada' } as unknown as Farmer;

  it('does not throw when farms and farmProfiles are absent', () => {
    expect(() => resolveFarm(bare)).not.toThrow();
    expect(resolveFarm(bare)).toBeNull();
    expect(() => resolveFarms(bare)).not.toThrow();
    expect(resolveFarms(bare)).toEqual([]);
  });

  it('still prefers the server-chosen primary farm when there is one', () => {
    const withFarm = { ...bare, farm: { cropType: 'maize', farmSizeAcres: 3 } } as unknown as Farmer;
    expect(resolveFarm(withFarm)).toEqual({ cropType: 'maize', farmSizeAcres: 3 });
  });
});
