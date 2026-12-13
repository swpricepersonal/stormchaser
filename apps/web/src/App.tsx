import { useEffect } from 'react';
import { GlobeView } from './globe/GlobeView';
import { useLayers } from './layers/layerStore';
import { layerDefaults, layerExclusive } from './layers/registry';
import { useClockDriver } from './time/useClockDriver';
import { startStationsSync } from './stations/stationsStore';
import { startEventsSync } from './storms/eventsStore';
import { applyUrl, syncUrl } from './time/urlState';
import { Drawer } from './ui/Drawer';
import { AppBanner } from './ui/AppBanner';
import { Wall } from './wall/Wall';
import { WebcamViewer } from './ui/WebcamsSection';
import { TourCaption } from './tour/TourCaption';
import { startWebcamsSync } from './webcams/webcamsStore';
import { HoverCard } from './ui/HoverCard';
import { LeftRail } from './ui/LeftRail';
import { LiveAnnouncer } from './ui/LiveAnnouncer';
import { Scrubber } from './ui/Scrubber';
import { TopBar } from './ui/TopBar';
import { useKeyboard } from './ui/useKeyboard';
import { useUi } from './ui/uiStore';
import { startMobileLayout } from './ui/mobileLayout';
import './App.css';

// Before first render: restore layer settings and read ?case=/&t= so the globe starts at the right time.
useLayers.getState().init(layerDefaults(), layerExclusive());
applyUrl();

export function App() {
  useClockDriver();
  useKeyboard();
  useEffect(() => syncUrl(), []);
  useEffect(() => startEventsSync(), []);
  useEffect(() => startStationsSync(), []);
  useEffect(() => startWebcamsSync(), []);
  useEffect(() => startMobileLayout(), []);
  const sheet = useUi((s) => (s.sheetFull ? 'sheet-full' : s.drawerOpen ? 'sheet-half' : ''));
  return (
    <div
      className={`app ${sheet}`}
      // Browsers without overflow: clip (older Safari) can scroll the box: put it back.
      onScroll={(e) => {
        e.currentTarget.scrollTop = 0;
        e.currentTarget.scrollLeft = 0;
      }}
    >
      <GlobeView />
      <TopBar />
      <LeftRail />
      <Drawer />
      <Scrubber />
      <HoverCard />
      <TourCaption />
      <Wall />
      <WebcamViewer />
      <AppBanner />
      <LiveAnnouncer />
    </div>
  );
}
