import { describe, it, expect } from 'vitest';
import { StudentProfileSchema, StudentProfilePatchSchema } from '../src/shared/types';

describe('Zod 4 Profile Creation vs Partial Patch Schemas (Phase A0)', () => {
  it('StudentProfileSchema applies defaults for fresh student creation', () => {
    const fresh = StudentProfileSchema.parse({});
    expect(fresh.name).toBe('Student');
    expect(fresh.stage).toBe('UG 2nd Year');
    expect(fresh.dailyMinutes).toBe(90);
    expect(fresh.interests).toEqual([]);
    expect(fresh.selectedCareer).toBe('');
  });

  it('StudentProfilePatchSchema does NOT inject defaults for omitted fields', () => {
    const patch = StudentProfilePatchSchema.parse({ dailyMinutes: 30 });
    expect(patch.dailyMinutes).toBe(30);
    expect(patch.name).toBeUndefined();
    expect(patch.stage).toBeUndefined();
    expect(patch.selectedCareer).toBeUndefined();
    expect(patch.interests).toBeUndefined();
    expect(patch.currentSkills).toBeUndefined();
  });

  it('StudentProfilePatchSchema allows empty patch without resetting fields', () => {
    const patch = StudentProfilePatchSchema.parse({});
    expect(Object.keys(patch)).toHaveLength(0);
  });

  it('StudentProfilePatchSchema preserves explicit clearing of fields', () => {
    const patch = StudentProfilePatchSchema.parse({ selectedCareer: '', interests: [] });
    expect(patch.selectedCareer).toBe('');
    expect(patch.interests).toEqual([]);
    expect(patch.name).toBeUndefined();
  });

  it('StudentProfilePatchSchema rejects invalid dailyMinutes', () => {
    const res = StudentProfilePatchSchema.safeParse({ dailyMinutes: 5 });
    expect(res.success).toBe(false);
  });
});
