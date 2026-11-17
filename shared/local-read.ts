import { z } from 'zod';

export const localReadSchema = z.object({
  id: z.string(),
  method: z.enum(['http', 'browser', 'terminal']).optional(),
  command: z.string().max(8192).optional(),
  cwd: z.string().optional(),
  exitCode: z.number().int().nullable().optional(),
  warnings: z.array(z.string()).max(20).optional(),
  url: z
    .string()
    .url()
    .refine((value) => /^https?:\/\//i.test(value))
    .optional(),
  status: z.enum(['success', 'error']),
  text: z.string().max(24000).optional(),
  error: z.string().optional(),
  truncated: z.boolean().optional(),
});
export type LocalRead = z.infer<typeof localReadSchema>;
