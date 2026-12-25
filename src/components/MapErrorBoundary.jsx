import { Component } from 'react'

// A rejected lazy import is cached for this document. Returning to training must
// not reload it or discard a draft; explicit reload fetches the current entrypoint.
export default class MapErrorBoundary extends Component {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div className="page-inner stack" role="alert">
        <h2 className="t-head">地图暂时无法显示</h2>
        <p className="t-sub">{this.props.hasDraft
          ? '当前记组尚未保存。请先返回训练继续编辑，保存后再重试地图。'
          : '训练和数据仍可使用。网络恢复后可重新载入应用，再打开地图。'}</p>
        <button type="button" className="btn btn-primary" onClick={this.props.onReturn}>返回训练</button>
        {!this.props.hasDraft && <button type="button" className="btn btn-ghost" onClick={() => window.location.reload()}>重新载入应用</button>}
      </div>
    )
  }
}
