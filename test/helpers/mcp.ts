import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { Db } from '../../src/db/client';
import { createSproutServer } from '../../src/mcp/server';

/** An MCP client talking to Sprout's server in memory, as one student. */
export async function connectClient(db: Db, studentId: string, now = () => new Date()) {
  const server = createSproutServer({ db, studentId, now });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(clientSide);
  const call = async (name: string, args: Record<string, unknown>) => {
    const res = (await client.callTool({ name, arguments: args })) as {
      isError?: boolean;
      content: { type: string; text: string }[];
    };
    const text = res.content.map((c) => c.text).join('\n');
    return { isError: res.isError === true, text, json: () => JSON.parse(text) as Record<string, unknown> };
  };
  return { client, call };
}

/** A small valid node bank. */
export function sampleNodes() {
  const checks = (c: string) => [
    { question: `What is ${c}?`, answer_key: [`Defines ${c}`, 'Names the gradient'] },
    { question: `Give an example of ${c}.`, answer_key: ['Any correct example'] },
  ];
  return [
    { id: 'diffusion', concept: 'Diffusion', summary: 'Net movement down a concentration gradient.', checks: checks('diffusion'), weight: 2 } as Record<string, any>,
    { id: 'osmosis', concept: 'Osmosis', summary: 'Diffusion of water across a membrane.', checks: checks('osmosis'), weight: 3, depends_on: ['diffusion'] },
    { id: 'tonicity', concept: 'Tonicity', summary: 'Hypo-, iso- and hypertonic solutions.', checks: checks('tonicity'), weight: 3, depends_on: ['osmosis'] },
  ];
}
