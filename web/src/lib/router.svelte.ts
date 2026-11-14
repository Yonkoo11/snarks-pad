// Path router (the routes are in routes.ts): the current route as reactive state, kept in step with the page address
// (https://snarks.fun/coin/<mint>). Links are plain <a href="/path">; a click on one is taken over here so the page does not reload.
import './legacy'
import { captureReferrer } from './referral'
import { parseRoute, type Route } from './routes'

const here = () => location.pathname + location.search

class Router {
  route = $state<Route>(parseRoute(here()))
  private path = location.pathname
  constructor() {
    captureReferrer()
    addEventListener('popstate', () => {
      captureReferrer()
      this.route = parseRoute(here())
      // only a different page returns to the top: a layer opening or closing (?sheet=) keeps the reader where they were
      if (location.pathname !== this.path) { this.path = location.pathname; scrollTo({ top: 0 }) }
    })
    document.addEventListener('click', (e) => this.onClick(e))
  }
  /** The page rewrote its own address without a popstate (a profile tab, history.replaceState): read the route again so the state is the address. */
  sync(): void {
    this.route = parseRoute(here())
  }
  /** Go to a page of this site, e.g. go('/coin/<mint>'), as a link click would. */
  go(to: string): void {
    const url = new URL(to, location.origin)
    if (url.origin !== location.origin) { location.href = url.href; return }
    if (url.pathname + url.search === here()) return
    history.pushState(null, '', url.pathname + url.search)
    dispatchEvent(new PopStateEvent('popstate'))
  }
  private onClick(e: MouseEvent): void {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null
    if (!a || (a.target && a.target !== '_self') || a.hasAttribute('download')) return
    const url = new URL(a.href, location.href)
    if (url.origin !== location.origin || /^\/(api|i|m)\//.test(url.pathname)) return
    if (parseRoute(url.pathname + url.search).name === 'missing' && url.pathname !== '/404') {
      // not one of this app's pages (a file such as /og.jpg): let the browser load it
      return
    }
    e.preventDefault()
    this.go(url.pathname + url.search)
  }
}
export const router = new Router()
