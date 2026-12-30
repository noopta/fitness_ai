// Whose body the 3D demos show: what was last picked on this phone, else the
// sex on the profile. Null for the moment it takes to read the pick, so the
// demo loads the right body once instead of two.

import { useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { demoSex, type DemoSex } from '@axiom/agent-ui-core';
import { useAuth } from '../../context/AuthContext';

const KEY = 'v2.exerciseDemo.sex';

function fromProfile(coachProfile: string | null | undefined): DemoSex {
  try { return demoSex(JSON.parse(coachProfile ?? '{}')?.gender); } catch { return 'male'; }
}

export function useDemoSex(): [DemoSex | null, (sex: DemoSex) => void] {
  const { user } = useAuth();
  const [sex, setSex] = useState<DemoSex | null>(null);
  useEffect(() => {
    let gone = false;
    const mine = fromProfile(user?.coachProfile);
    AsyncStorage.getItem(KEY).then((v) => { if (!gone) setSex(v ? demoSex(v) : mine); }, () => { if (!gone) setSex(mine); });
    return () => { gone = true; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return [sex, (next) => { setSex(next); void AsyncStorage.setItem(KEY, next).catch(() => {}); }];
}
