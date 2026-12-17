// 表示言語（日本語 / 英語）
// 決め方：アドレスの ?lang=en / ?lang=ja → 前に選んだ言語 → 端末の言語（日本語以外は英語）
import React, { useEffect, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

const LKEY = 'lang';

function fromUrl() {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return null;
  const m = /[?&]lang=(ja|en)\b/.exec(window.location.search || '');
  return m ? m[1] : null;
}

function fromDevice() {
  let l = '';
  try {
    if (typeof navigator !== 'undefined' && navigator.language) l = navigator.language;
    else l = Intl.DateTimeFormat().resolvedOptions().locale || '';
  } catch (e) {}
  return l.toLowerCase().startsWith('ja') ? 'ja' : 'en';
}

export function useLang() {
  const url = fromUrl();
  const [lang, setLangState] = useState(url || fromDevice());
  useEffect(() => {
    if (url) return;
    AsyncStorage.getItem(LKEY).then((v) => { if (v === 'ja' || v === 'en') setLangState(v); }).catch(() => {});
  }, []);
  const setLang = (v) => {
    setLangState(v);
    AsyncStorage.setItem(LKEY, v).catch(() => {});
  };
  return [lang, setLang];
}

// 右上の切り替えボタン（いまが日本語なら「EN」、英語なら「日本語」と出る）
export function LangToggle({ lang, setLang, dark }) {
  return (
    <Pressable onPress={() => setLang(lang === 'ja' ? 'en' : 'ja')} style={[s.btn, dark && s.dark]} hitSlop={8}>
      <Text style={[s.text, dark && s.darkText]}>{lang === 'ja' ? 'EN' : '日本語'}</Text>
    </Pressable>
  );
}

// web 版のタブのタイトルも合わせる
export function useDocTitle(title) {
  useEffect(() => {
    if (Platform.OS === 'web' && typeof document !== 'undefined') document.title = title;
  }, [title]);
}

const s = StyleSheet.create({
  btn: { position: 'absolute', top: 12, right: 12, zIndex: 10, borderWidth: 1, borderColor: 'rgba(0,0,0,0.25)', borderRadius: 14, paddingVertical: 4, paddingHorizontal: 10, backgroundColor: 'rgba(255,255,255,0.7)' },
  text: { fontSize: 13, fontWeight: 'bold', color: '#333' },
  dark: { borderColor: 'rgba(255,255,255,0.4)', backgroundColor: 'rgba(0,0,0,0.25)' },
  darkText: { color: '#FFF' },
});
