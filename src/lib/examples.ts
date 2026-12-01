import { CATALOG_ID } from './a2ui/constants';
import { WEATHER_ACTION, WEATHER_CITIES, WEATHER_RESULT_PATH } from '../../shared/weather-action';

export function chartExample(variant: 'bar' | 'line' | 'area' | 'pie' = 'bar') {
  const surfaceId = `example-${variant}`;
  return [
    { version: 'v0.9', createSurface: { surfaceId, catalogId: CATALOG_ID } },
    {
      version: 'v0.9',
      updateComponents: {
        surfaceId,
        components: [
          { id: 'root', component: 'Column', children: ['title', 'note', 'chart'] },
          { id: 'title', component: 'Text', variant: 'h3', text: '一周阅读时长' },
          { id: 'note', component: 'Text', variant: 'caption', text: '示例数据 · 单位：分钟' },
          {
            id: 'chart',
            component: 'Chart',
            variant,
            data: { path: '/rows' },
            xKey: 'day',
            series: [{ key: 'minutes', label: '阅读时长' }],
            height: 260,
          },
        ],
      },
    },
    {
      version: 'v0.9',
      updateDataModel: {
        surfaceId,
        path: '/',
        value: {
          rows: [
            { day: '周一', minutes: 25 },
            { day: '周二', minutes: 40 },
            { day: '周三', minutes: 30 },
            { day: '周四', minutes: 55 },
            { day: '周五', minutes: 45 },
            { day: '周六', minutes: 80 },
            { day: '周日', minutes: 60 },
          ],
        },
      },
    },
  ];
}

export function formExample() {
  const surfaceId = 'example-form';
  return [
    { version: 'v0.9', createSurface: { surfaceId, catalogId: CATALOG_ID } },
    {
      version: 'v0.9',
      updateComponents: {
        surfaceId,
        components: [
          { id: 'root', component: 'Column', children: ['title', 'topic', 'time', 'submit'] },
          { id: 'title', component: 'Text', variant: 'h3', text: '安排一次学习' },
          { id: 'topic', component: 'TextField', label: '学习主题', value: { path: '/topic' } },
          {
            id: 'time',
            component: 'TextField',
            label: '可用时间（分钟）',
            variant: 'number',
            value: { path: '/minutes' },
          },
          {
            id: 'submit',
            component: 'Button',
            variant: 'primary',
            child: 'label',
            action: {
              event: {
                name: 'create_plan',
                context: { topic: { path: '/topic' }, minutes: { path: '/minutes' } },
              },
            },
          },
          { id: 'label', component: 'Text', text: '生成学习计划' },
        ],
      },
    },
    {
      version: 'v0.9',
      updateDataModel: { surfaceId, path: '/', value: { topic: 'HTTP 缓存', minutes: '30' } },
    },
  ];
}

export function weatherExample() {
  const surfaceId = 'example-weather';
  return [
    { version: 'v0.9', createSurface: { surfaceId, catalogId: CATALOG_ID } },
    {
      version: 'v0.9',
      updateComponents: {
        surfaceId,
        components: [
          {
            id: 'root',
            component: 'Column',
            children: ['title', 'city', 'lookup', 'result', 'source'],
          },
          { id: 'title', component: 'Text', variant: 'h3', text: '城市天气查询' },
          {
            id: 'city',
            component: 'Select',
            label: '城市',
            options: Object.entries(WEATHER_CITIES).map(([value, city]) => ({
              value,
              label: city.label,
            })),
            value: { path: '/cityId' },
          },
          {
            id: 'lookup',
            component: 'Button',
            variant: 'primary',
            child: 'lookup-label',
            action: {
              event: { name: WEATHER_ACTION, context: { cityId: { path: '/cityId' } } },
            },
          },
          { id: 'lookup-label', component: 'Text', text: '查询天气' },
          { id: 'result', component: 'Text', variant: 'body', text: { path: WEATHER_RESULT_PATH } },
          { id: 'source', component: 'Text', variant: 'caption', text: '天气数据来自 Open-Meteo' },
        ],
      },
    },
    {
      version: 'v0.9',
      updateDataModel: {
        surfaceId,
        path: '/',
        value: { cityId: 'shanghai', weatherResult: '' },
      },
    },
  ];
}

export const suggestions = [
  {
    label: '把数据变成图表',
    prompt:
      '请用柱状图展示这周阅读时长：周一25、周二40、周三30、周四55、周五45、周六80、周日60分钟，并简短分析。',
  },
  {
    label: '一起制定计划',
    prompt: '用可填写的表单询问我想学的主题和每天可用的时间，提交后在原界面显示学习计划。',
  },
  {
    label: '比较几个方案',
    prompt: '用表格比较 SQLite、PostgreSQL 和 MySQL 的适用场景与取舍，不需要虚构性能数据。',
  },
];

export function listExample() {
  const surfaceId = 'example-list';
  return [
    { version: 'v0.9', createSurface: { surfaceId, catalogId: CATALOG_ID } },
    {
      version: 'v0.9',
      updateComponents: {
        surfaceId,
        components: [
          { id: 'root', component: 'Column', children: ['title', 'list'] },
          { id: 'title', component: 'Text', text: '阅读清单（示例数据）', variant: 'h3' },
          {
            id: 'list',
            component: 'List',
            direction: 'vertical',
            children: { componentId: 'item', path: '/items' },
          },
          { id: 'item', component: 'Card', child: 'body' },
          { id: 'body', component: 'Column', children: ['name', 'open'] },
          { id: 'name', component: 'Text', text: { path: 'name' } },
          {
            id: 'open',
            component: 'Button',
            child: 'label',
            action: { event: { name: 'show_details', context: { name: { path: 'name' } } } },
          },
          { id: 'label', component: 'Text', text: '展开说明' },
        ],
      },
    },
    {
      version: 'v0.9',
      updateDataModel: {
        surfaceId,
        path: '/',
        value: { items: [{ name: 'HTTP 缓存' }, { name: 'TLS 握手' }] },
      },
    },
  ];
}

export function tableExample() {
  const surfaceId = 'example-table';
  return [
    { version: 'v0.9', createSurface: { surfaceId, catalogId: CATALOG_ID } },
    {
      version: 'v0.9',
      updateComponents: {
        surfaceId,
        components: [
          {
            id: 'root',
            component: 'Table',
            caption: '阅读记录（示例数据）',
            columns: [
              { key: 'topic', header: '主题' },
              { key: 'minutes', header: '分钟' },
            ],
            rows: { path: '/rows' },
          },
        ],
      },
    },
    {
      version: 'v0.9',
      updateDataModel: {
        surfaceId,
        path: '/',
        value: {
          rows: [
            { topic: 'HTTP 缓存', minutes: 30 },
            { topic: 'TLS 握手', minutes: 45 },
          ],
        },
      },
    },
  ];
}

export function actionUpdateExample() {
  return [
    {
      version: 'v0.9',
      updateComponents: {
        surfaceId: 'example-form',
        components: [
          {
            id: 'root',
            component: 'Column',
            children: ['title', 'topic', 'time', 'submit', 'status'],
          },
          { id: 'status', component: 'Text', text: { path: '/status' } },
        ],
      },
    },
    {
      version: 'v0.9',
      updateDataModel: {
        surfaceId: 'example-form',
        path: '/status',
        value: '计划建议：先复习概念，再用一个小例子验证。此内容未保存到外部系统。',
      },
    },
  ];
}
