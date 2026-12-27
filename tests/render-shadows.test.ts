import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { QUALITY_STEPS, QualityGovernor } from '../src/render/quality';
import { SHADOW_TIERS, SunShadow, installSoftShadowFilter } from '../src/render/shadows';

describe('soft shadow filter', () => {
  it('replaces the stock 5-tap block (fails if a three upgrade changes the shader chunk)', () => {
    installSoftShadowFilter();
    const chunk = THREE.ShaderChunk.shadowmap_pars_fragment;
    expect(chunk).toContain('for ( int i = 0; i < 6; i ++ )');
    expect(chunk).toContain('for ( int i = 0; i < 3; i ++ )'); // the cheap one, for phones
    expect(chunk).not.toContain('vogelDiskSample( 0, 5, phi )');
  });
});

describe('SunShadow', () => {
  it('snaps the shadow box to whole texels so resting shadows never crawl', () => {
    const sun = new SunShadow(SHADOW_TIERS[0]!);
    const texel = (2 * 2.8) / SHADOW_TIERS[0]!.size;
    // moving the robot by less than a texel must not move the box; the box centre always sits on the texel grid
    const at = (x: number) => {
      sun.follow(new THREE.Vector3(x, 0.3, 0.4));
      return sun.light.target.position.clone();
    };
    const a = at(1.0);
    const right = new THREE.Vector3().crossVectors(sun.light.shadow.camera.up, sun.light.position.clone().sub(sun.light.target.position)).normalize();
    const b = at(1.0 + texel * 0.2);
    const onGrid = (v: THREE.Vector3) => v.dot(right) / texel;
    expect(Math.abs(onGrid(a) - Math.round(onGrid(a)))).toBeLessThan(1e-3);
    expect(Math.abs(onGrid(b) - Math.round(onGrid(b)))).toBeLessThan(1e-3);
    expect(a.distanceTo(b)).toBeLessThan(texel * 1.5);
  });

  it('can be switched off and on', () => {
    const sun = new SunShadow(SHADOW_TIERS[0]!);
    expect(sun.enabled).toBe(true);
    sun.setTier(SHADOW_TIERS[2]!);
    expect(sun.enabled).toBe(false);
    expect(sun.light.castShadow).toBe(false);
    sun.setTier(SHADOW_TIERS[1]!);
    expect(sun.light.shadow.mapSize.x).toBe(1024);
    expect(sun.light.castShadow).toBe(true);
  });
});

describe('QualityGovernor', () => {
  const run = (g: QualityGovernor, ms: number, seconds: number) => {
    for (let t = 0; t < seconds * 1000; t += ms) g.sample(ms);
  };
  it('stays put at 60 fps, ignoring a hitch', () => {
    let steps = 0;
    const g = new QualityGovernor(() => steps++);
    run(g, 16.7, 6);
    g.sample(180);
    run(g, 16.7, 6);
    expect(steps).toBe(0);
  });
  it('goes to the cheapest look when every step helps but none is enough, and stays there', () => {
    const seen: number[] = [];
    let step = 0;
    const g = new QualityGovernor((q) => seen.push((step = QUALITY_STEPS.indexOf(q))));
    for (let t = 0; t < 60_000; ) {
      const ms = 60 - 6 * step;
      g.sample(ms);
      t += ms;
    }
    expect(seen).toEqual([3, 5]);
  });
  it('gives the picture back when cheaper ones do not make the frames shorter (a phone that saves power)', () => {
    const seen: number[] = [];
    const g = new QualityGovernor((q) => seen.push(QUALITY_STEPS.indexOf(q)), 2);
    run(g, 33.3, 40);
    expect(seen).toEqual([4, 5, 2]);
  });
  it('comes back up when frames are short, and gives up on a step that does not hold', () => {
    let step = 0;
    let ups = 0;
    const g = new QualityGovernor((q) => {
      const to = QUALITY_STEPS.indexOf(q);
      if (to < step) ups++;
      step = to;
    });
    // a device that can only just hold step 2
    for (let t = 0; t < 120_000; ) {
      const ms = step < 2 ? 24 : 16.7;
      g.sample(ms);
      t += ms;
    }
    expect(step).toBeGreaterThanOrEqual(1);
    expect(ups).toBeGreaterThan(0);
    expect(ups).toBeLessThan(6); // no flapping: 6, 12, 24, 48 s between the tries
  });
  it('does not count a hidden or paused frame as load', () => {
    let steps = 0;
    const g = new QualityGovernor(() => steps++);
    for (let i = 0; i < 500; i++) g.sample(900);
    expect(steps).toBe(0);
  });
});
