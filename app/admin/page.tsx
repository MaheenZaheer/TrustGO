export default function AdminDashboard() {
  return (
    <div className="max-w-6xl mx-auto">
      <header className="mb-8">
        <h1 className="text-3xl font-bold text-gray-900">Dashboard Overview</h1>
        <p className="text-gray-500 mt-1">Monitor TrustGO platform activity and user metrics.</p>
      </header>

      {/* Metrics Grid */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-8">
        <div className="bg-white p-6 rounded-2xl shadow-sm border border-gray-100">
          <h3 className="text-sm font-medium text-gray-500 mb-2">Total Passengers</h3>
          <p className="text-3xl font-bold text-gray-900">1,248</p>
          <span className="text-sm text-[#0D7A66] font-medium">+12% this month</span>
        </div>
        
        <div className="bg-white p-6 rounded-2xl shadow-sm border border-gray-100">
          <h3 className="text-sm font-medium text-gray-500 mb-2">Verified Drivers</h3>
          <p className="text-3xl font-bold text-gray-900">342</p>
          <span className="text-sm text-[#0D7A66] font-medium">+5% this month</span>
        </div>

        <div className="bg-white p-6 rounded-2xl shadow-sm border border-gray-100">
          <h3 className="text-sm font-medium text-gray-500 mb-2">Active Rides</h3>
          <p className="text-3xl font-bold text-gray-900">28</p>
          <span className="text-sm text-gray-400 font-medium">Right now</span>
        </div>
      </div>

      {/* Recent Activity Table */}
      <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
        <div className="px-6 py-4 border-b border-gray-100 bg-gray-50/50">
          <h2 className="text-lg font-semibold text-gray-900">Recent Registrations</h2>
        </div>
        <div className="p-6">
          <p className="text-gray-500 text-sm">Table component will be populated with Supabase data here.</p>
          {/* Future implementation: Map through your Supabase users table here */}
        </div>
      </div>
    </div>
  );
}