import { A2UI_CLOSE_TAG, A2UI_OPEN_TAG } from '../constants';

export { A2UI_CLOSE_TAG, A2UI_OPEN_TAG };

export const A2UI_INFERENCE_OPEN_TAG = '<a2ui>';
export const A2UI_INFERENCE_CLOSE_TAG = '</a2ui>';

export const A2UI_SCHEMA_BLOCK_START = '---BEGIN A2UI JSON SCHEMA---';
export const A2UI_SCHEMA_BLOCK_END = '---END A2UI JSON SCHEMA---';

export const DEFAULT_WORKFLOW_RULES = `
The generated response MUST follow these rules:
- The response can contain one or more A2UI JSON blocks when UI is needed.
- Each A2UI JSON block MUST be wrapped in \`${A2UI_OPEN_TAG}\` and \`${A2UI_CLOSE_TAG}\` tags.
- Between or around these blocks, you can provide conversational text.
- The JSON part MUST be a single, raw JSON array of A2UI messages and MUST validate against the provided A2UI JSON SCHEMA.
- Top-Down Component Ordering: Within the \`components\` list of a message:
    - For a NEW surface, the 'root' component MUST be the FIRST element. In-place updates may omit unchanged components, including root.
    - Parent components MUST appear before their child components.
    The host validates the complete block before rendering it.
`;
