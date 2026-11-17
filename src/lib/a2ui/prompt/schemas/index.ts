import type { JsonObject } from '../types';
import catalog from '../../catalog.json';
import common from '../../common_types.json';
import protocol from '../../server_to_client.json';
export const SERVER_TO_CLIENT_SCHEMA = protocol as JsonObject;
export const COMMON_TYPES_SCHEMA = common as unknown as JsonObject;
export const SHADCN_CATALOG_SCHEMA = catalog as unknown as JsonObject;
