import { describe, expect, it } from 'vitest';
import { checkGraph, conceptKey, findCycles, nodeSchema } from '../src/courses/nodeBank';
import { sampleNodes } from './helpers/mcp';

const parse = (nodes: unknown[]) => nodes.map((n) => nodeSchema.parse(n));

describe('node bank checks', () => {
  it('accepts a valid bank and keeps its order', () => {
    const result = checkGraph(parse(sampleNodes()));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.nodes.map((n) => [n.concept, n.position])).toEqual([['Diffusion', 0], ['Osmosis', 1], ['Tonicity', 2]]);
  });

  it('compares names ignoring case and extra spaces', () => {
    expect(conceptKey('  Cell   Membrane ')).toBe('cell membrane');
  });

  it('rejects duplicate ids and names, unknown and self dependencies', () => {
    const nodes = sampleNodes();
    nodes.push({ ...nodes[0]!, id: 'diffusion-2', concept: 'diffusion ' });
    nodes.push({ ...nodes[0]!, concept: 'Something else' });
    nodes[1]!.depends_on = ['diffusion', 'active-transport'];
    nodes[2]!.depends_on = ['tonicity'];
    const result = checkGraph(parse(nodes));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.problems).toEqual(
        expect.arrayContaining([
          expect.stringMatching(/nodes\[3\] "diffusion": same concept name as nodes\[0\]/),
          expect.stringMatching(/nodes\[4\] "Something else": id "diffusion" is already used by nodes\[0\]/),
          expect.stringMatching(/"active-transport", which is not an id/),
          expect.stringMatching(/nodes\[2\] "Tonicity": depends on itself/),
        ]),
      );
    }
  });

  it('refers to dependencies by id only, not by name', () => {
    const nodes = sampleNodes();
    nodes[1]!.depends_on = ['Diffusion'];
    expect(() => parse(nodes)).toThrow();
  });

  it('names the concepts in a dependency cycle', () => {
    const nodes = sampleNodes();
    nodes[0]!.depends_on = ['tonicity'];
    const result = checkGraph(parse(nodes));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.problems).toEqual(['Dependency cycle: "Diffusion" -> "Tonicity" -> "Osmosis" -> "Diffusion".']);
  });

  it('finds each cycle once', () => {
    expect(findCycles([[1], [0], [3], [2]])).toHaveLength(2);
    expect(findCycles([[1], [2], []])).toEqual([]);
  });

  it('enforces the node shape strictly', () => {
    const base = sampleNodes()[0]!;
    expect(() => nodeSchema.parse({ ...base, checks: base.checks.slice(0, 1) })).toThrow();
    expect(() => nodeSchema.parse({ ...base, weight: 4 })).toThrow();
    expect(() => nodeSchema.parse({ ...base, weight: 2.5 })).toThrow();
    expect(() => nodeSchema.parse({ ...base, lane: 'x' })).toThrow();
    expect(() => nodeSchema.parse({ ...base, checks: [{ question: 'q' }, { question: 'q2', answer_key: ['a'] }] })).toThrow();
    expect(() => nodeSchema.parse({ ...base, checks: [{ question: 'q', answer_key: 'a' }, { question: 'q2', answer_key: ['a'] }] })).toThrow();
    expect(() => nodeSchema.parse({ ...base, checks: [{ question: 'q', answer_key: [] }, { question: 'q2', answer_key: ['a'] }] })).toThrow();
    expect(() => nodeSchema.parse({ ...base, id: 'Has Spaces' })).toThrow();
    const { id: _drop, ...noId } = base;
    expect(() => nodeSchema.parse(noId)).toThrow();
  });
});
