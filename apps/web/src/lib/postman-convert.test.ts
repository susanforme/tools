import { describe, expect, it } from 'vitest';
import { convertPostmanCollection } from './postman-convert';

function convert(item: unknown[]) {
  return convertPostmanCollection(
    JSON.stringify({
      info: { name: 'Fixtures' },
      variable: [{ key: 'base', value: 'https://example.com/api' }],
      item,
    }),
    'No example supplied',
  );
}

describe('Postman Collection conversion', () => {
  it('converts nested folders, base and path variables, multiple query values and saved response examples', () => {
    const output = convert([
      {
        name: 'Things',
        item: [
          {
            name: 'Read a thing',
            request: {
              method: 'GET',
              url: {
                raw: '{{base}}/things/:id?tag=a&tag=b&skip=disabled',
                variable: [{ key: 'id', value: '231' }],
                query: [
                  { key: 'tag', value: 'a' },
                  { key: 'tag', value: 'b' },
                  { key: 'skip', value: 'disabled', disabled: true },
                ],
              },
            },
            response: [
              {
                code: 200,
                status: 'OK',
                name: 'Regular',
                header: [{ key: 'Content-Type', value: 'application/json' }],
                body: '{"ok":true}',
              },
              {
                code: 200,
                status: 'OK',
                name: 'Empty',
                header: [{ key: 'Content-Type', value: 'application/json' }],
                body: '{}',
              },
            ],
          },
        ],
      },
    ]);
    expect(output.operationCount).toBe(1);
    expect(output.curl).toContain(
      'https://example.com/api/things/231?tag=a&tag=b',
    );
    expect(output.document).toMatchObject({
      paths: {
        '/api/things/{id}': {
          get: {
            tags: ['Things'],
            parameters: [
              { name: 'id', in: 'path', required: true, example: '231' },
              { name: 'tag', in: 'query', example: ['a', 'b'] },
            ],
            responses: {
              '200': {
                content: {
                  'application/json': {
                    examples: {
                      example1: { value: { ok: true } },
                      example2: { value: {} },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });
    expect(output.warnings).toEqual([]);
  });

  it('reports duplicate operations while retaining separate cURL commands and protection for local files', () => {
    const raw = {
      name: 'Raw request',
      request: {
        method: 'POST',
        url: 'https://example.com/things',
        header: [{ key: 'Authorization', value: 'omitted-credential' }],
        body: { mode: 'raw', raw: "@literal-file: O'Reilly" },
      },
    };
    const multipart = {
      name: 'Form request',
      request: {
        method: 'POST',
        url: 'https://example.com/things',
        body: {
          mode: 'formdata',
          formdata: [
            { key: 'text', value: '@literal-text' },
            { key: 'file', type: 'file', src: '/tmp/omitted-local-path.txt' },
          ],
        },
      },
    };
    const output = convert([raw, multipart]);
    expect(output.operationCount).toBe(1);
    expect(output.requestCount).toBe(2);
    expect(output.warnings.map(({ code }) => code)).toEqual([
      'auth',
      'fileBody',
      'duplicateOperation',
    ]);
    expect(output.curl).toContain("--data-raw '@literal-file: O'\\''Reilly'");
    expect(output.curl).toContain("--form-string 'text=@literal-text'");
    expect(JSON.stringify(output)).not.toMatch(
      /omitted-credential|omitted-local-path/,
    );
  });

  it('keeps the required path parameter names consistent across alternative methods', () => {
    const output = convert([
      {
        name: 'GET',
        request: { method: 'GET', url: 'https://example.com/things/:id' },
      },
      {
        name: 'PUT',
        request: { method: 'PUT', url: 'https://example.com/things/:key' },
      },
    ]);
    expect(output.document).toMatchObject({
      paths: {
        '/things/{id}': {
          get: { parameters: [{ name: 'id', in: 'path', required: true }] },
          put: { parameters: [{ name: 'id', in: 'path', required: true }] },
        },
      },
    });
  });
});
