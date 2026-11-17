import { useEffect, useRef } from 'react';
import { createComponentImplementation } from '@a2ui/react/v0_9';
import { ButtonApi } from '@a2ui/web_core/v0_9/basic_catalog';

import { Button as UIButton } from '@/components/ui/button';

const VARIANT_MAP: Record<string, 'default' | 'ghost'> = {
  primary: 'default',
  borderless: 'ghost',
};

export const Button = createComponentImplementation(ButtonApi, ({ props, buildChild }) => {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    // Nested A2UI custom elements do not reliably contribute to a button's accessible name.
    const updateLabel = () =>
      element.setAttribute('aria-label', element.textContent?.trim() || '提交');
    updateLabel();
    const observer = new MutationObserver(updateLabel);
    observer.observe(element, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, []);
  const variant = (props.variant && VARIANT_MAP[props.variant]) || 'outline';

  return (
    <UIButton
      ref={ref}
      variant={variant}
      onClick={() => {
        void props.action?.();
      }}
      disabled={props.isValid === false}
    >
      {props.child ? buildChild(props.child) : null}
    </UIButton>
  );
});
