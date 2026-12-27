import './strings.js'
import { createRoot } from 'react-dom/client'
import { RackService } from 'racklist'
import 'racklist/rack.css'
import './kube.css'
import def from './def.jsx'
import { Fresh } from './parts.jsx'

// Everyone only reads here: the jobs are the cluster's.
createRoot(document.getElementById('root')).render(
  <RackService def={def} slots={{ locked: true, barTools: (api) => <Fresh api={api} /> }} />)
