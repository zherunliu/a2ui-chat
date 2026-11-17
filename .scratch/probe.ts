import { validateBlock } from '../src/lib/a2ui/validate';
const msgs = [
  { version: 'v0.9', createSurface: { surfaceId: 'probe', catalogId: 'a2ui.org:catalog:shadcn' } },
  {
    version: 'v0.9',
    updateComponents: {
      surfaceId: 'probe',
      components: [
        {
          id: 'root',
          component: 'List',
          direction: 'vertical',
          children: { componentId: 'card', path: '/items' },
        },
        { id: 'card', component: 'Card', child: 'box' },
        { id: 'box', component: 'Column', children: ['t', 'row'] },
        { id: 't', component: 'Text', text: { path: 'title' } },
        { id: 'row', component: 'Row', children: ['b1'] },
        {
          id: 'b1',
          component: 'Button',
          child: 'bl',
          action: { event: { name: 'x', context: { id: { path: 'id' } } } },
        },
        { id: 'bl', component: 'Text', text: 'go' },
      ],
    },
  },
  {
    version: 'v0.9',
    updateDataModel: { surfaceId: 'probe', path: '/', value: { items: [{ id: 'a', title: 'A' }] } },
  },
];
const r = validateBlock(JSON.stringify(msgs));
console.log(r.error ?? 'OK');
