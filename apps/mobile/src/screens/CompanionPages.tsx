import React, { useEffect, useRef, useState } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import type { Session } from '../session/Session';
import type { PlatformBridge } from '../session/platform';
import type { GenerationJobView, JournalEvent } from '../../../../packages/contracts/src/index';
import { Action, Copy, Page, Icon, colors, s, titleFont } from './shared';
import { WashiSurface } from '../components/washi/WashiSurface';
import { weatherLabels, weatherSummary, WeatherVisual } from '../components/EnvironmentBar';
import * as wire from '../session/companion-wire';
import { PetLoading } from '../components/PetLoading';

export function EnvironmentPage({
  session,
  platform,
}: {
  session: Session;
  platform: PlatformBridge;
  close: () => void;
}) {
  const [phase, setPhase] = useState<'idle' | 'locating' | 'saving' | 'checking' | 'revoking'>('idle');
  const [error, setError] = useState('');
  const [settings, setSettings] = useState(false);
  const busy = phase !== 'idle';
  const working = useRef(false);
  const environment = session.state.companion?.environment;

  async function work(operation: () => Promise<unknown>, next: typeof phase) {
    if (working.current) return;
    working.current = true;
    setPhase(next);
    setError('');
    setSettings(false);
    try {
      await operation();
    } catch (e) {
      const code = e instanceof Error ? e.message : '';
      const errors: Record<string, string> = {
        LOCATION_DENIED: '定位没有获准，时间照常显示。请在系统设置中允许使用位置后重试。',
        LOCATION_SERVICES_DISABLED: '系统定位服务未开启，请在系统设置中开启后重试。',
        LOCATION_TIMEOUT: '定位超时，请检查定位服务和网络后重试。',
        CITY_NOT_FOUND: '暂时没能识别所在城市，请稍后重试。',
        LOCATION_UNAVAILABLE: '暂时无法获取城市，请检查定位服务和网络后重试。',
        LOCATION_BUSY: '正在获取城市，请稍后重试。',
        WEATHER_NOT_CONFIGURED: '天气服务暂未配置，请稍后重新同步城市。',
        ENVIRONMENT_PENDING: '上次环境设置还没确认，请先核对。',
        REVISION_CONFLICT: '城市设置已在别处更新，请重新同步。',
      };
      setError(errors[code] ?? '这次没能更新，请检查连接后重试。');
      setSettings(code === 'LOCATION_DENIED' || code === 'LOCATION_SERVICES_DISABLED');
    } finally {
      working.current = false;
      setPhase('idle');
    }
  }

  return (
    <Page variant="compact" title="一起感受今天" subtitle="时间跟随小屋，天气来自你授权的城市">
      <WashiSurface tone="blue" style={styles.weatherCard}>
        <Copy>
          {environment
            ? `${environment.localDate} ${environment.localTime.slice(0, 5)} · ${environment.timezone}`
            : '时间正在同步。'}
        </Copy>
        <Text style={styles.city}>{environment?.cityLabel ?? '尚未同步城市'}</Text>
        <View style={styles.weatherLine}>
          <WeatherVisual environment={environment} size={38} />
          <Text style={styles.weather}>
            {environment && environment.weatherCode !== 'unknown'
              ? weatherLabels[environment.weatherCode]
              : weatherSummary(environment)}
            {environment?.temperatureC !== null && environment?.temperatureC !== undefined
              ? ` · ${Math.round(environment.temperatureC)}°C`
              : ''}
          </Text>
        </View>
        {environment?.asOf && (
          <Copy>
            天气资料时间：{new Date(environment.asOf).toLocaleString('zh-CN', { timeZone: environment.timezone })}
            {environment.freshness === 'stale' ? ' · 待更新' : ''}
          </Copy>
        )}
        {environment?.consent === 'granted' &&
          (environment.weatherStatus === 'disabled' ? (
            <Copy>城市已同步，天气服务暂未开启。开启后会自动更新，无需重新授权。</Copy>
          ) : environment.weatherStatus === 'unavailable' ? (
            <Copy>城市已同步，天气暂不可用，稍后会自动重试。</Copy>
          ) : environment.weatherCode === 'unknown' ? (
            <Copy>城市已同步，天气待更新。天气恢复后会自动补上。</Copy>
          ) : null)}
      </WashiSurface>
      <Copy>
        允许获取所在城市，让我和你一起感受今天的天气。只在你点击时获取前台位置，用于识别城市；不追踪后台位置。
      </Copy>
      {environment?.consent !== 'granted' && (
        <Action
          label={phase === 'locating' ? '正在获取城市…' : phase === 'saving' ? '正在同步城市…' : '授权并同步所在城市'}
          busy={phase === 'locating' || phase === 'saving'}
          themeRole="primary"
          primary
          disabled={busy || !!session.state.environmentPending || !platform.locateCity}
          onPress={() => {
            void work(async () => {
              if (!platform.locateCity) return;
              const owner = session.state.account?.id;
              const city = await platform.locateCity();
              if (session.state.account?.id !== owner) return;
              setPhase('saving');
              await session.environmentWrite({
                expectedRevision: session.state.companion?.environment.revision ?? 0,
                timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
                city,
              });
            }, 'locating');
          }}
        />
      )}
      {environment?.consent === 'granted' && (
        <Action
          label={phase === 'revoking' ? '正在停止同步…' : '停止同步城市天气'}
          busy={phase === 'revoking'}
          themeRole="secondary"
          outline
          disabled={busy}
          onPress={() => {
            void work(() => session.environmentWrite('revoke'), 'revoking');
          }}
        />
      )}
      {session.state.environmentPending && (
        <Action
          label={phase === 'checking' ? '正在核对…' : '核对上次环境设置'}
          busy={phase === 'checking'}
          themeRole="secondary"
          outline
          disabled={busy}
          onPress={() => {
            void work(() => session.environmentWrite(), 'checking');
          }}
        />
      )}
      <Copy>天气数据：Open-Meteo 模型估计。天气未知或资料过期时，小屋会保留准确的更新时间，不把旧资料当作实时观测。</Copy>
      {!!error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
      {settings && (
        <Action
          label="打开系统设置"
          themeRole="secondary"
          outline
          disabled={busy}
          onPress={() => {
            void Linking.openSettings().catch(() =>
              setError('无法打开系统设置，请手动允许定位后回来重试。'),
            );
          }}
        />
      )}
    </Page>
  );
}

const jobLabels: Record<GenerationJobView['status'], string> = {
  queued: '等待制作',
  submitted: '正在制作',
  processing: '正在整理画面',
  awaiting_review: '画面待检查',
  ready: '已加入动作库',
  failed: '这次没能做好',
  unknown: '制作结果待确认',
  budget_blocked: '今天的制作额度暂不足',
  obsolete: '适用于先前的外观',
  cancelled: '已取消',
};

type RecordsProps = {
  session: Session;
  close: () => void;
  chat: () => void;
};
export function CompanionRecords(props: RecordsProps) {
  const petId = props.session.state.snapshot?.pet.id;
  return <Journal key={petId} session={props.session} chat={props.chat} petId={petId} />;
}

function Journal({ session, chat, petId }: Pick<RecordsProps, 'session' | 'chat'> & { petId?: string }) {
  const [records, setRecords] = useState<{ events: JournalEvent[]; jobs: GenerationJobView[] } | null>(null);
  const [error, setError] = useState('');
  const events = records?.events ?? [], jobs = records?.jobs ?? [];

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = async () => {
      if (!petId) return;
      try {
        const [journal, generation] = await Promise.all([
          session.chatRead(`/me/pets/${petId}/journal`),
          session.chatRead(`/me/pets/${petId}/generation-jobs`),
        ]);
        if (!wire.journal(journal) || !wire.generationJobs(generation)) throw new Error('INVALID_RESPONSE');
        if (alive) {
          setRecords({ events: journal.items, jobs: generation.items });
          setError('');
        }
      } catch {
        if (alive) setError('生活记录暂时没送到，请稍后再来看看。');
      }
      if (alive) timer = setTimeout(refresh, 5000);
    };
    void refresh();
    return () => {
      alive = false;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [session, petId]);

  return (
    <Page
      variant="compact"
      title="它的小日子"
      subtitle="最近 48 小时的片刻"
      footer={<Action label="和它聊聊" themeRole="primary" primary onPress={chat} />}>
      {!!error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
      {jobs.length > 0 && (
        <>
          <Text style={styles.heading}>新的表达</Text>
          {jobs.map(job => (
            <WashiSurface tone="blue" key={job.id} style={styles.job}>
              <View style={styles.weatherLine}>
                {job.status === 'ready' && <Icon name="check" size={18} />}
                <View style={{ flex: 1 }}>
                  <Copy>{job.description}</Copy>
                  <Text style={styles.meta}>
                    {jobLabels[job.status] ?? '状态待更新'}
                    {job.status === 'ready' ? '，下次聊天或生活中可以用到' : ''}
                  </Text>
                </View>
              </View>
            </WashiSurface>
          ))}
        </>
      )}
      {petId && !records && !error && <View style={s.loadingSection}><PetLoading size={110} accessibilityLabel="正在读取生活记录" /></View>}
      {(!petId || records) && !events.length && <Copy>先陪它待一会儿，发生过的小事会留在这里。</Copy>}
      {events.map((event, index) => (
        <View key={event.id} style={styles.row}>
          {(!index || events[index - 1]?.localDate !== event.localDate) && (
            <Text style={styles.heading}>{event.localDate}</Text>
          )}
          <Text style={styles.meta}>
            {new Date(event.at).toLocaleTimeString('zh-CN', {
              timeZone: event.timezone,
              hour: '2-digit',
              minute: '2-digit',
            })}
          </Text>
          <Copy>{event.text}</Copy>
        </View>
      ))}
    </Page>
  );
}

const styles = StyleSheet.create({
  heading: {
    fontFamily: titleFont,
    fontSize: 16,
    lineHeight: 24,
    color: colors.ink,
    marginTop: 8,
  },
  weatherCard: {
    borderRadius: 18,
    padding: 16,
    gap: 10,
    marginVertical: 4,
  },
  city: {
    fontFamily: titleFont,
    fontSize: 22,
    lineHeight: 30,
    color: colors.ink,
  },
  weatherLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  weather: {
    fontFamily: titleFont,
    fontSize: 17,
    lineHeight: 24,
    color: colors.ink,
    flex: 1,
  },
  job: {
    borderRadius: 14,
    padding: 12,
    marginBottom: 8,
  },
  row: {
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
    gap: 4,
  },
  meta: {
    fontSize: 12,
    lineHeight: 18,
    color: colors.muted,
  },
  error: {
    fontSize: 13,
    lineHeight: 20,
    color: colors.error,
  },
});
