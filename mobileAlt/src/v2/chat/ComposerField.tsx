// The Anakin composer's text field, holding its own text.
//
// Typing used to set state on HomePage, so every keystroke re-rendered the
// whole screen (its dozens of animated styles included) before the next key
// could land: typing lagged and the keystroke ripple trailed the text. Here the
// keystroke re-renders only this field. HomePage reads the text from a ref and
// re-renders only when the field flips between empty and not (the ↑ button).
import React, { forwardRef, useImperativeHandle, useRef, useState } from 'react';
import { TextInput, type TextInputProps } from 'react-native';
import Animated from 'react-native-reanimated';

const AnimatedTextInput = Animated.createAnimatedComponent(TextInput);

export interface ComposerFieldHandle {
  /** Replace the text (draft edit, ask-in-composer, clear after send). */
  setText: (v: string) => void;
}

type Props = Omit<TextInputProps, 'value' | 'defaultValue' | 'onChangeText'> & {
  /** Called before the field re-renders, so keystroke feedback lands with the key. */
  onChangeText: (v: string) => void;
  /** Ref to the underlying TextInput (focus, blur). */
  inputRef: React.RefObject<TextInput | null>;
  style?: any;
};

export const ComposerField = React.memo(forwardRef<ComposerFieldHandle, Props>(function ComposerField({ onChangeText, inputRef, ...rest }, ref) {
  const [value, setValue] = useState('');
  const onChange = useRef(onChangeText);
  onChange.current = onChangeText;
  useImperativeHandle(ref, () => ({ setText: (v: string) => setValue(v) }), []);
  return (
    <AnimatedTextInput
      ref={inputRef as any}
      {...rest}
      value={value}
      onChangeText={(v: string) => { onChange.current(v); setValue(v); }}
    />
  );
}));
