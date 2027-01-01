// Hand-written DSH client bundle for dsh-live-share.
// Architectural invariants (INV-2 / AC-01 / B08):
//   - Injects ONLY ['slots'] (ZERO sessions, conversation, agents, or tools injection!).
//   - Mounts a sessionless Guest entry in 'sidebar.panellist' + 'main' so Guest can open
//     the Live Share Pure Chat Dialog without activating ANY local Guest session or workspace.
//   - Optionally registers 'sidebar.right.pane.tab' ONLY when ctx.sidebarRightTabs exists.
//   - Hides HostControlSection completely in 'client' mode (default).
(function () {
  'use strict';
  if (typeof window === 'undefined') return;
  if (window.__dshLiveShareClientLoaded === true) return;
  if (!window.__ModuleLoader__ || typeof window.__ModuleLoader__.load !== 'function') return;
  window.__dshLiveShareClientLoaded = true;

  window.__ModuleLoader__.load({
    id: 'dsh-live-share',
    factory: function (require) {
      var React = require('react');
      var h = React.createElement;
      var PANEL_ID = 'dsh-live-share';
      var SIDE_ID = 'dsh-live-share/panel';
      var SIDE_KIND = 'dsh-live-share';
      var MODE = (typeof window.__DSH_LIVE_SHARE_MODE__ === 'string' && window.__DSH_LIVE_SHARE_MODE__)
        ? window.__DSH_LIVE_SHARE_MODE__
        : 'client';
      var SHOW_HOST_CONTROL = MODE === 'host' || MODE === 'dual';
      var GUEST_BRIDGE_URL = (typeof window.__DSH_LIVE_SHARE_CLIENT_URL__ === 'string' && window.__DSH_LIVE_SHARE_CLIENT_URL__)
        ? window.__DSH_LIVE_SHARE_CLIENT_URL__
        : 'http://127.0.0.1:8932/';
      var HOST_CONTROL_URL = (typeof window.__DSH_LIVE_SHARE_HOST_URL__ === 'string' && window.__DSH_LIVE_SHARE_HOST_URL__)
        ? window.__DSH_LIVE_SHARE_HOST_URL__
        : 'http://127.0.0.1:8931/';

      var GuestDialogPane = function () {
        return h('div', {
          style: { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, width: '100%' },
        }, h('iframe', {
          src: GUEST_BRIDGE_URL,
          title: 'Live Share 远端对话框',
          sandbox: 'allow-scripts allow-same-origin allow-forms allow-downloads',
          style: { flex: '1 1 auto', width: '100%', border: 0, minHeight: 0, background: '#FAF9F5' },
        }));
      };

      var SidebarNavEntry = function (props) {
        var iconSize = (props && typeof props.size === 'number') ? props.size : 18;
        var active = Boolean(props && props.active);
        return h('svg', {
          width: iconSize,
          height: iconSize,
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: active ? 2 : 1.8,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': 'true',
          focusable: 'false',
          style: { display: 'block', flex: 'none' }
        },
          h('path', { d: 'M12 3a4 4 0 0 1 4 4v1a4 4 0 0 1 4 4v1a4 4 0 0 1-4 4' }),
          h('path', { d: 'M16 10a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v1a4 4 0 0 0 4 4h4a4 4 0 0 0 4-4z' }),
          h('path', { d: 'M8 15v4l4-4' })
        );
      };

      var HostControlSection = function () {
        return h('iframe', {
          src: HOST_CONTROL_URL,
          title: 'Live Share Host 共享控制台',
          sandbox: 'allow-scripts allow-same-origin allow-forms',
          style: {
            display: 'block',
            width: '100%',
            height: 'min(78vh, 860px)',
            minHeight: '540px',
            border: 0,
            borderRadius: '12px',
            background: '#FAF9F5',
          },
        });
      };

      function apply(ctx) {
        if (ctx.slots && typeof ctx.slots.inject === 'function') {
          // 1. Primary sessionless Guest mount: left sidebar panel entry + main canvas (zero local session required!)
          ctx.slots.inject('sidebar.panellist', function () {
            return ctx.slots.register({
              name: 'sidebar.panellist',
              id: PANEL_ID,
              order: 25,
              label: function () { return 'Live Share'; },
            }, SidebarNavEntry);
          });

          ctx.slots.inject('main', function () {
            return ctx.slots.register({
              name: 'main',
              key: PANEL_ID,
            }, GuestDialogPane);
          });

          // 2. Optional right-sidebar mount ONLY if sidebarRightTabs is available in host DSH build.
          var rightTabs = null;
          try {
            rightTabs = (ctx.get && typeof ctx.get === 'function')
              ? (ctx.get('sidebarRightTabs') || null)
              : (ctx.sidebarRightTabs || null);
          } catch (ignore) {
            rightTabs = null;
          }
          if (rightTabs && typeof rightTabs.register === 'function') {
            if (typeof ctx.effect === 'function') {
              ctx.effect(function () {
                return rightTabs.register({
                  id: SIDE_ID,
                  kind: SIDE_KIND,
                  priority: 'extension',
                  title: function () { return 'Live Share'; },
                  guide: [{
                    id: 'dsh-live-share',
                    order: 20,
                    title: function () { return 'Live Share 远端对话'; },
                    description: function () { return '独立远端共享对话框（不触碰本机 Agent 与其他插件）'; },
                  }],
                });
              }, 'dsh-live-share: optional side tab type');
            }
            ctx.slots.inject('sidebar.right.pane.tab', function () {
              return ctx.slots.register({
                name: 'sidebar.right.pane.tab',
                key: SIDE_ID,
              }, GuestDialogPane);
            });
          }

          // 3. Host Control settings section mounted ONLY in host/dual mode (hidden in Guest client mode).
          if (SHOW_HOST_CONTROL) {
            ctx.slots.inject('settings.section', function () {
              return ctx.slots.register({
                name: 'settings.section',
                id: 'dsh-live-share-host-control',
                order: 75,
                label: function () { return 'Live Share 共享控制'; },
              }, HostControlSection);
            });
          }
        }
      }

      // Strictly UI-only injection: ZERO access to Guest sessions, conversation, agents, or other plugins.
      return { apply: apply, inject: ['slots'] };
    },
  });
})();
