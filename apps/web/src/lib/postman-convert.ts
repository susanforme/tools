type JsonObject = Record<string, unknown>;
type Pair = { key: string; value: string; description: string; file: boolean };
type Variables = Map<string, string>;
type Resolve = (input: string) => string;

export type PostmanWarning =
  | 'auth'
  | 'scripts'
  | 'variables'
  | 'unsupportedUrl'
  | 'unsupportedMethod'
  | 'duplicateOperation'
  | 'unsupportedBody'
  | 'fileBody'
  | 'invalidHeader';

type Warn = (code: PostmanWarning, name: string) => void;

type RequestUrl = {
  server: string;
  path: string;
  curl: string;
  query: Pair[];
  pathVariables: Pair[];
};

type RequestBody = {
  contentType: string;
  example: unknown;
  schema: JsonObject | null;
  curlArgs: string[];
};

export type PostmanConversion = {
  document: JsonObject;
  curl: string;
  requestCount: number;
  operationCount: number;
  warnings: { code: PostmanWarning; name: string }[];
};

const SUPPORTED_METHODS = new Set([
  'get',
  'put',
  'post',
  'delete',
  'options',
  'head',
  'patch',
  'trace',
]);
const PROTECTED_HEADERS =
  /^(authorization|proxy-authorization|cookie|set-cookie|x-api-key)$/i;
const TOKEN = /^[!#$%&'*+.^_\x60|~\w-]+$/;
const TEMPLATE = /\{\{([^{}]+)\}\}/g;
const PATH_PARAMETER = /\{([^{}\/]+)\}/g;
const MAX_EXPANDED_FIELD = 5 * 1024 * 1024;

function object(value: unknown): JsonObject {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as JsonObject)
    : {};
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function string(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function valueString(value: unknown): string {
  if (value === undefined || value === null) return '';
  return typeof value === 'string' ? value : JSON.stringify(value);
}

function description(value: unknown): string {
  return string(value) || string(object(value).content);
}

function pairs(value: unknown): Pair[] {
  return list(value).flatMap((item) => {
    const row = object(item);
    if (typeof row.key !== 'string' || row.disabled === true) return [];
    return [
      {
        key: row.key,
        value: valueString(row.value),
        description: description(row.description),
        file: row.type === 'file',
      },
    ];
  });
}

function scopeVariables(parent: Variables, overrides: unknown): Variables {
  const values = pairs(overrides);
  if (values.length === 0) return parent;
  const scope = new Map(parent);
  for (const variable of values) scope.set(variable.key, variable.value);
  return scope;
}

function makeResolver(scope: Variables, missing: () => void): Resolve {
  return (input) => {
    let resolved = input;
    for (let depth = 0; depth < 8; depth++) {
      let length = resolved.length;
      const next = resolved.replace(
        TEMPLATE,
        (expression: string, name: string) => {
          const replacement = scope.get(name.trim()) ?? expression;
          length += replacement.length - expression.length;
          if (length > MAX_EXPANDED_FIELD) throw Error('tooLarge');
          return replacement;
        },
      );
      if (next === resolved) break;
      resolved = next;
    }
    if (/\{\{[^{}]+\}\}/.test(resolved)) missing();
    return resolved;
  };
}

function joined(value: unknown, separator: string): string {
  return Array.isArray(value)
    ? value.map(string).join(separator)
    : string(value);
}

function requestUrl(value: unknown, resolve: Resolve): RequestUrl | null {
  const url = object(value);
  const host = joined(url.host, '.');
  const explicitPath = joined(url.path, '/');
  const raw =
    string(value) ||
    string(url.raw) ||
    (host
      ? `${string(url.protocol) ? `${string(url.protocol)}://` : /^\{\{/.test(host) ? '' : 'https://'}${host}${url.port ? `:${valueString(url.port)}` : ''}${explicitPath ? `/${explicitPath}` : ''}`
      : '');
  if (!raw) return null;

  const pathVariables = pairs(url.variable);
  // 保留路径变量，使 OpenAPI 可以描述参数而非单个实例。
  const hostPlaceholder = /^(\{\{[^{}]+\}\})(?=[/?#]|$)/.exec(raw)?.[1];
  const source = hostPlaceholder
    ? resolve(hostPlaceholder) + raw.slice(hostPlaceholder.length)
    : raw;
  const [withoutHash = ''] = source.split('#', 1);
  const queryIndex = withoutHash.indexOf('?');
  const rawPath =
    queryIndex === -1 ? withoutHash : withoutHash.slice(0, queryIndex);
  const rawSearch = queryIndex === -1 ? '' : withoutHash.slice(queryIndex + 1);
  const originAndPath = /^(https?:\/\/[^/]+)(\/.*)?$/i.exec(rawPath);
  const unresolvedBase =
    !originAndPath && /^(\{\{[^{}]+\}\})(\/.*)?$/.exec(rawPath);
  let server = '';
  let curlBase = '';
  let path = rawPath;
  if (originAndPath) {
    const origin = resolve(originAndPath[1] ?? '');
    try {
      const parsed = new URL(origin);
      if (parsed.username || parsed.password || !parsed.host) return null;
      server = parsed.origin;
      curlBase = server;
    } catch {
      if (!/\{\{[^{}]+\}\}/.test(origin)) return null;
      curlBase = origin;
    }
    path = originAndPath[2] ?? '/';
  } else if (unresolvedBase) {
    curlBase = resolve(unresolvedBase[1] ?? '');
    path = unresolvedBase[2] ?? '/';
  } else if (!rawPath.startsWith('/')) {
    return null;
  } else {
    curlBase = resolve('{{baseUrl}}');
  }

  const query = Array.isArray(url.query)
    ? pairs(url.query)
    : Array.from(
        new URLSearchParams(rawSearch),
        ([key, value]): Pair => ({
          key,
          value,
          description: '',
          file: false,
        }),
      );
  const resolvedQuery = query.map((row) => ({
    ...row,
    key: resolve(row.key),
    value: resolve(row.value),
  }));
  const queryString = new URLSearchParams(
    resolvedQuery.map(({ key, value }) => [key, value]),
  ).toString();
  const pathDefinitions = new Map(
    pathVariables.map((param) => [param.key, param]),
  );
  const openApiPath = path
    .replace(/(^|\/):([\p{L}\p{N}_.-]+)(?=\/|$)/gu, '$1{$2}')
    .replace(TEMPLATE, (_, name: string) => `{${name.trim()}}`)
    .replace(/ /g, '%20');
  if (/[{}\r\n\0]/.test(openApiPath.replace(PATH_PARAMETER, ''))) return null;
  const pathParams = Array.from(
    new Set(
      Array.from(
        openApiPath.matchAll(PATH_PARAMETER),
        (match) => match[1] ?? '',
      ),
    ),
    (key): Pair => {
      const variable = pathDefinitions.get(key);
      return {
        key,
        value: resolve(variable?.value || `{{${key}}}`),
        description: variable?.description ?? '',
        file: false,
      };
    },
  );
  const curlPath = openApiPath.replace(PATH_PARAMETER, (_, key: string) => {
    const example = pathParams.find((param) => param.key === key)?.value ?? '';
    return encodeURIComponent(example || `{{${key}}}`)
      .replace(/%7B/g, '{')
      .replace(/%7D/g, '}');
  });
  return {
    server,
    path: openApiPath,
    curl: curlBase + curlPath + (queryString ? `?${queryString}` : ''),
    query: resolvedQuery,
    pathVariables: pathParams,
  };
}

function headerPairs(input: unknown, resolve: Resolve): Pair[] {
  if (typeof input === 'string') {
    const headers = input.split(/\r?\n/).flatMap((line): Pair[] => {
      const separator = line.indexOf(':');
      if (separator < 1) return [];
      return [
        {
          key: line.slice(0, separator).trim(),
          value: line.slice(separator + 1).trim(),
          description: '',
          file: false,
        },
      ];
    });
    return headers.map((header) => ({
      ...header,
      value: resolve(header.value),
    }));
  }
  return pairs(input).map((header) => ({
    ...header,
    key: resolve(header.key),
    value: resolve(header.value),
  }));
}

function mediaType(value: string): string {
  const first = value.split(';', 1)[0]?.trim().toLowerCase() ?? '';
  return /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(first) ? first : '';
}

function jsonExample(value: string): unknown {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return value;
  }
}

function formBody(
  form: Pair[],
  multipart: boolean,
  resolve: Resolve,
): RequestBody {
  const fields = new Map<string, Pair[]>();
  for (const field of form) {
    const key = resolve(field.key);
    const entry = {
      ...field,
      key,
      value: field.file ? '' : resolve(field.value),
    };
    const previous = fields.get(key);
    if (previous) previous.push(entry);
    else fields.set(key, [entry]);
  }
  const fieldSchema = (field: Pair) => ({
    type: 'string',
    ...(field.file ? { format: 'binary' } : {}),
  });
  const properties = Object.fromEntries(
    Array.from(fields, ([key, values]) => [
      key,
      values.length > 1
        ? { type: 'array', items: fieldSchema(values[0]!) }
        : fieldSchema(values[0]!),
    ]),
  );
  const entries = Array.from(fields.values())
    .flat()
    .filter((field) => !field.file);
  const examples = Object.fromEntries(
    Array.from(fields.keys()).flatMap((key) => {
      const values =
        fields
          .get(key)
          ?.filter((field) => !field.file)
          .map((field) => field.value) ?? [];
      return values.length
        ? [[key, values.length > 1 ? values : values[0]]]
        : [];
    }),
  );
  return {
    contentType: multipart
      ? 'multipart/form-data'
      : 'application/x-www-form-urlencoded',
    schema: { type: 'object', properties },
    example: examples,
    curlArgs: multipart
      ? entries
          .filter(({ key }) => key && !/[=\r\n\0]/.test(key))
          .map(
            ({ key, value }) =>
              `--form-string ${shellQuote(`${key}=${value}`)}`,
          )
      : [
          `--data-raw ${shellQuote(new URLSearchParams(entries.map(({ key, value }) => [key, value])).toString())}`,
        ],
  };
}

function requestBody(
  input: unknown,
  contentType: string,
  resolve: Resolve,
  warn: (code: PostmanWarning) => void,
): RequestBody | null {
  const body = object(input);
  const mode = string(body.mode);
  if (!mode || body.disabled === true) return null;

  if (mode === 'formdata' || mode === 'urlencoded') {
    const fields = pairs(body[mode]);
    if (fields.some((field) => field.file)) warn('fileBody');
    return formBody(fields, mode === 'formdata', resolve);
  }

  if (mode === 'file') {
    warn('fileBody');
    return {
      contentType: contentType || 'application/octet-stream',
      example: undefined,
      schema: { type: 'string', format: 'binary' },
      curlArgs: [],
    };
  }

  let payload: string;
  if (mode === 'raw') {
    payload = resolve(string(body.raw));
    if (!contentType) {
      const language = string(object(object(body.options).raw).language);
      const media: Record<string, string> = {
        json: 'application/json',
        xml: 'application/xml',
        html: 'text/html',
        javascript: 'application/javascript',
      };
      contentType = Object.hasOwn(media, language)
        ? media[language]!
        : 'text/plain';
      if (
        language === '' &&
        /^[{[]/.test(payload.trim()) &&
        typeof jsonExample(payload) !== 'string'
      ) {
        contentType = 'application/json';
      }
    }
  } else if (mode === 'graphql') {
    const graphql = object(body.graphql);
    const variables =
      typeof graphql.variables === 'string'
        ? jsonExample(resolve(graphql.variables || '{}'))
        : (graphql.variables ?? {});
    if (!variables || typeof variables !== 'object' || Array.isArray(variables))
      warn('unsupportedBody');
    payload = JSON.stringify({
      query: resolve(string(graphql.query)),
      variables,
    });
    contentType = contentType || 'application/json';
  } else {
    warn('unsupportedBody');
    return null;
  }
  return {
    contentType,
    example: /[+/]json$/.test(contentType) ? jsonExample(payload) : payload,
    schema: null,
    curlArgs: [`--data-raw ${shellQuote(payload)}`],
  };
}

function shellQuote(value: string): string {
  return "'" + value.replace(/'/g, "'\\''") + "'";
}

function parameters(rows: Pair[], location: 'path' | 'query' | 'header') {
  const groups = new Map<string, Pair[]>();
  for (const row of rows) {
    if (!row.key) continue;
    const key = location === 'header' ? row.key.toLowerCase() : row.key;
    const current = groups.get(key);
    if (current) current.push(row);
    else groups.set(key, [row]);
  }
  return Array.from(groups.values(), (group) => {
    const first = group[0]!;
    return {
      name: first.key,
      in: location,
      ...(location === 'path' ? { required: true } : {}),
      ...(first.description ? { description: first.description } : {}),
      schema:
        group.length > 1
          ? { type: 'array', items: { type: 'string' } }
          : { type: 'string' },
      example: group.length > 1 ? group.map((row) => row.value) : first.value,
    };
  });
}

type SavedResponse = {
  description: string;
  content: Record<
    string,
    { examples: Record<string, { summary?: string; value: unknown }> }
  >;
};

function responses(input: unknown, fallback: string): JsonObject {
  const result: Record<string, SavedResponse> = {};
  for (const [index, value] of list(input).entries()) {
    const row = object(value);
    const code =
      /^\d{3}$/.test(valueString(row.code)) &&
      Number(row.code) >= 100 &&
      Number(row.code) < 600
        ? valueString(row.code)
        : 'default';
    const name = string(row.name);
    const response = (result[code] ??= {
      description:
        string(row.status) ||
        name ||
        (code === 'default' ? fallback : `HTTP ${code}`),
      content: {},
    });
    const body = string(row.body);
    if (!body) continue;
    const explicit =
      headerPairs(row.header, (header) => header).find(
        ({ key }) => key.toLowerCase() === 'content-type',
      )?.value ?? '';
    const type =
      mediaType(explicit) ||
      (row._postman_previewlanguage === 'json'
        ? 'application/json'
        : 'text/plain');
    const content = (response.content[type] ??= { examples: {} });
    content.examples[`example${index + 1}`] = {
      ...(name ? { summary: name } : {}),
      value: /[+/]json$/.test(type) ? jsonExample(body) : body,
    };
  }
  const docs = Object.fromEntries(
    Object.entries(result).map(([code, value]) => [
      code,
      {
        description: value.description,
        ...(Object.keys(value.content).length
          ? { content: value.content }
          : {}),
      },
    ]),
  );
  return Object.keys(docs).length
    ? docs
    : { default: { description: fallback } };
}

export function convertPostmanCollection(
  source: string,
  responseFallback: string,
): PostmanConversion {
  const parsed: unknown = JSON.parse(source);
  const collection = object(parsed);
  const info = object(collection.info);
  if (!string(info.name) || !Array.isArray(collection.item))
    throw Error('invalid');

  const warnings: PostmanConversion['warnings'] = [];
  const seenWarnings = new Set<string>();
  const warn: Warn = (code, name) => {
    const key = `${code}\0${name}`;
    if (seenWarnings.has(key)) return;
    seenWarnings.add(key);
    warnings.push({ code, name });
  };
  const paths = new Map<string, JsonObject>();
  const pathTemplates = new Map<string, string>();
  const curl: string[] = [];
  let operationCount = 0;

  type Scope = {
    value: unknown;
    tags: string[];
    variables: Variables;
    auth: unknown;
  };
  const stack: Scope[] = [
    {
      value: collection,
      tags: [],
      variables: new Map(),
      auth: null,
    },
  ];
  while (stack.length > 0) {
    const scope = stack.pop()!;
    const item = object(scope.value);
    const name = string(item.name) || string(info.name);
    const variables = scopeVariables(scope.variables, item.variable);
    const auth = item.auth ?? scope.auth;
    if (list(item.event).length) warn('scripts', name);

    if (Array.isArray(item.item)) {
      const tags =
        item === collection || !string(item.name)
          ? scope.tags
          : [...scope.tags, name];
      const children: unknown[] = item.item;
      for (let i = children.length - 1; i >= 0; i--) {
        stack.push({ value: children[i], tags, variables, auth });
      }
      continue;
    }
    if (!item.request) continue;

    const request = object(item.request);
    const resolve = makeResolver(variables, () => warn('variables', name));
    const method = (string(request.method) || 'GET').toUpperCase();
    if (!/^[A-Z]+$/.test(method)) {
      warn('unsupportedMethod', name);
      continue;
    }
    const url = requestUrl(
      typeof item.request === 'string' ? item.request : request.url,
      resolve,
    );
    if (!url) {
      warn('unsupportedUrl', name);
      continue;
    }
    const requestAuth = object(request.auth ?? auth);
    if (
      (requestAuth.type && requestAuth.type !== 'noauth') ||
      object(request.url).auth
    ) {
      warn('auth', name);
    }
    const headers = headerPairs(request.header, resolve).filter(
      ({ key, value }) => {
        if (PROTECTED_HEADERS.test(key)) {
          warn('auth', name);
          return false;
        }
        if (!TOKEN.test(key) || /[\r\n\0]/.test(value)) {
          warn('invalidHeader', name);
          return false;
        }
        return true;
      },
    );
    const contentType = mediaType(
      headers.find(({ key }) => key.toLowerCase() === 'content-type')?.value ??
        '',
    );
    const body = requestBody(request.body, contentType, resolve, (code) =>
      warn(code, name),
    );

    const curlHeaders = headers.filter(
      ({ key }) =>
        body?.contentType !== 'multipart/form-data' ||
        key.toLowerCase() !== 'content-type',
    );
    if (body && !contentType && body.contentType !== 'multipart/form-data') {
      curlHeaders.push({
        key: 'Content-Type',
        value: body.contentType,
        description: '',
        file: false,
      });
    }
    curl.push(
      [
        `# ${name.replace(/[\r\n]/g, ' ')}`,
        `curl -q --globoff --proto '=http,https' --request ${method}`,
        ...curlHeaders.map(
          ({ key, value }) => `--header ${shellQuote(`${key}: ${value}`)}`,
        ),
        ...(body?.curlArgs ?? []),
        `--url ${shellQuote(url.curl)}`,
      ]
        .map((line, index, lines) => {
          if (index === 0) return line;
          return (
            (index > 1 ? '  ' : '') +
            line +
            (index < lines.length - 1 ? ' \\' : '')
          );
        })
        .join('\n'),
    );

    const verb = method.toLowerCase();
    if (!SUPPORTED_METHODS.has(verb)) {
      warn('unsupportedMethod', name);
      continue;
    }

    const identity = url.path.replace(PATH_PARAMETER, '{}');
    const previousTemplate = pathTemplates.get(identity);
    const path = previousTemplate ?? url.path;
    const existing = paths.get(path) ?? {};
    if (Object.hasOwn(existing, verb)) {
      warn('duplicateOperation', name);
      continue;
    }
    pathTemplates.set(identity, path);

    const pathNames = Array.from(
      path.matchAll(PATH_PARAMETER),
      (match) => match[1],
    );
    const pathKeyMap = new Map(
      Array.from(url.path.matchAll(PATH_PARAMETER), (match, index) => [
        match[1],
        pathNames[index],
      ]),
    );
    const params = [
      ...parameters(
        url.pathVariables.map((parameter) => ({
          ...parameter,
          key: pathKeyMap.get(parameter.key) ?? parameter.key,
        })),
        'path',
      ),
      ...parameters(url.query, 'query'),
      ...parameters(
        headers.filter(({ key }) => !/^(accept|content-type)$/i.test(key)),
        'header',
      ),
    ];
    const detail =
      description(request.description) || description(item.description);
    const operation: JsonObject = {
      summary: name,
      ...(detail ? { description: detail } : {}),
      ...(scope.tags.length > 0 ? { tags: [scope.tags.join(' / ')] } : {}),
      ...(url.server ? { servers: [{ url: url.server }] } : {}),
      ...(params.length > 0 ? { parameters: params } : {}),
      responses: responses(item.response, responseFallback),
    };
    if (body) {
      if (['post', 'put', 'patch', 'options'].includes(verb)) {
        operation.requestBody = {
          content: {
            [body.contentType]: {
              ...(body.schema ? { schema: body.schema } : {}),
              ...(body.example === undefined ? {} : { example: body.example }),
            },
          },
        };
      } else {
        warn('unsupportedBody', name);
      }
    }
    existing[verb] = operation;
    paths.set(path, existing);
    operationCount++;
  }

  if (!curl.length && !warnings.length) throw Error('noRequests');

  return {
    document: {
      openapi: '3.0.3',
      info: {
        title: string(info.name),
        version:
          string(info.version) || string(object(info.version).raw) || '1.0.0',
        ...(description(info.description)
          ? { description: description(info.description) }
          : {}),
      },
      paths: Object.fromEntries(paths),
    },
    curl: curl.length ? curl.join('\n\n') + '\n' : '',
    requestCount: curl.length,
    operationCount,
    warnings,
  };
}
