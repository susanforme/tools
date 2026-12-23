import { StringParam, useQueryParam } from '@/hooks/useQueryParams';
import { downloadBlob } from '@/lib/download';
import {
  convertPostmanCollection,
  type PostmanConversion,
} from '@/lib/postman-convert';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FileDropzone } from './file-dropzone';
import { MonacoTextEditor } from './monaco-editor';
import { Button } from './ui/button';
import { Tabs, TabsList, TabsTrigger } from './ui/tabs';

const FORMATS = ['yaml', 'json', 'curl'] as const;
type Format = (typeof FORMATS)[number];
type Conversion = PostmanConversion & { yaml: string };
type Status = 'loading' | 'invalid' | 'noRequests' | 'tooLarge' | null;

const MAX_BYTES = 5 * 1024 * 1024;

const SAMPLE = JSON.stringify(
  {
    info: {
      name: 'Example API',
      schema:
        'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
    },
    variable: [{ key: 'baseUrl', value: 'https://example.com' }],
    item: [
      {
        name: 'Read a task',
        request: {
          method: 'GET',
          url: {
            raw: '{{baseUrl}}/tasks/:id?include=notes',
            variable: [{ key: 'id', value: '1' }],
            query: [{ key: 'include', value: 'notes' }],
          },
        },
        response: [
          {
            name: 'Task found',
            status: 'OK',
            code: 200,
            header: [{ key: 'Content-Type', value: 'application/json' }],
            body: '{"id":1,"name":"Write docs"}',
          },
        ],
      },
    ],
  },
  null,
  2,
);

const FORMAT_CONFIG = {
  yaml: { name: 'openapi.yaml', mime: 'application/yaml', language: 'yaml' },
  json: { name: 'openapi.json', mime: 'application/json', language: 'json' },
  curl: { name: 'requests.txt', mime: 'text/plain', language: 'shell' },
} as const;

export function PostmanConvertPanel() {
  const { t } = useTranslation();
  const [format, setFormat] = useQueryParam<Format>(
    'postmanFormat',
    StringParam,
    'yaml',
  );
  const activeFormat = FORMATS.includes(format) ? format : 'yaml';
  const [source, setSource] = useState('');
  const [result, setResult] = useState<Conversion | null>(null);
  const [status, setStatus] = useState<Status>(null);
  const revision = useRef(0);
  const config = FORMAT_CONFIG[activeFormat];
  const output = !result
    ? ''
    : {
        yaml: result.yaml,
        json: JSON.stringify(result.document, null, 2),
        curl: result.curl,
      }[activeFormat];

  function setInput(value: string) {
    revision.current++;
    setSource(value);
    setResult(null);
    setStatus(null);
  }

  async function convert(value: string, file: File | null = null) {
    const version = ++revision.current;
    setResult(null);
    setStatus('loading');
    if (file) setSource('');
    const size = file?.size ?? new Blob([value]).size;
    if (size > MAX_BYTES) {
      setStatus('tooLarge');
      return;
    }

    try {
      const text = file ? await file.text() : value;
      if (revision.current !== version) return;
      if (file) setSource(text);
      const converted = convertPostmanCollection(
        text,
        t('postmanConvert.fallbackResponse'),
      );
      const { dump } = await import('js-yaml');
      const yaml = dump(converted.document, { lineWidth: -1, noRefs: true });
      if (revision.current !== version) return;
      setResult({ ...converted, yaml });
      setStatus(null);
    } catch (error) {
      if (revision.current !== version) return;
      const message = (error as Error).message;
      setStatus(
        message === 'noRequests' || message === 'tooLarge'
          ? message
          : 'invalid',
      );
    }
  }

  const warnings = result?.warnings ?? [];

  return (
    <div className="space-y-4">
      <FileDropzone
        accept=".json,application/json"
        onFiles={(files) => files[0] && void convert('', files[0].file)}
        className="flex min-h-20 items-center justify-center rounded-xl p-4 text-center text-sm"
      >
        {t('postmanConvert.drop')}
      </FileDropzone>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="min-w-0 space-y-2">
          <MonacoTextEditor
            label={t('postmanConvert.input')}
            language="json"
            height="360px"
            value={source}
            onChange={setInput}
          />
          <div className="flex flex-wrap gap-2">
            <Button
              onClick={() => void convert(source)}
              disabled={!source.trim() || status === 'loading'}
            >
              {t('postmanConvert.convert')}
            </Button>
            <Button variant="outline" onClick={() => setInput(SAMPLE)}>
              {t('postmanConvert.sample')}
            </Button>
          </div>
        </div>
        <div className="min-w-0 space-y-2">
          <MonacoTextEditor
            label={t(`postmanConvert.${activeFormat}`)}
            language={config.language}
            height="360px"
            readOnly
            value={output}
          />
          <div className="flex flex-wrap items-center gap-2">
            <Tabs
              value={activeFormat}
              onValueChange={(value) => setFormat(value as Format)}
            >
              <TabsList className="h-auto flex-wrap">
                {FORMATS.map((option) => (
                  <TabsTrigger key={option} value={option}>
                    {t(`postmanConvert.${option}`)}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
            <Button
              variant="outline"
              disabled={!output}
              onClick={() =>
                downloadBlob(
                  new Blob([output], { type: config.mime }),
                  config.name,
                )
              }
            >
              {t('postmanConvert.download')}
            </Button>
          </div>
        </div>
      </div>
      {status === 'loading' && (
        <p className="text-sm text-muted-foreground" role="status">
          {t('postmanConvert.loading')}
        </p>
      )}
      {status && status !== 'loading' && (
        <p className="text-sm text-destructive" role="alert">
          {t(`postmanConvert.${status}`)}
        </p>
      )}
      {result && (
        <p className="text-sm text-muted-foreground" role="status">
          {t('postmanConvert.summary', {
            requests: result.requestCount,
            operations: result.operationCount,
          })}
        </p>
      )}
      {warnings.length > 0 && (
        <details className="space-y-2 rounded-lg border p-3 text-sm">
          <summary className="cursor-pointer font-medium">
            {t('postmanConvert.warnings', { count: warnings.length })}
          </summary>
          <ul className="max-h-60 list-inside list-disc space-y-1 overflow-y-auto break-words text-muted-foreground">
            {warnings.map(({ code, name }) => (
              <li key={`${code}:${name}`}>
                {name} · {t(`postmanConvert.warning.${code}`)}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
