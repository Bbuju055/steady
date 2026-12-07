Pod::Spec.new do |s|
  s.name           = 'WatchLink'
  s.version        = '1.0.0'
  s.summary        = 'Keeps the Steady Apple Watch app in step with the phone.'
  s.description    = 'Sends today and the workout in progress to the watch with WatchConnectivity, and passes the watch actions (start, log a set, skip rest) back to the app.'
  s.author         = ''
  s.homepage       = 'https://github.com/Bbuju055/steady'
  s.license        = { :type => 'UNLICENSED' }
  s.platforms      = { :ios => '15.1' }
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks     = 'WatchConnectivity'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES', 'SWIFT_COMPILATION_MODE' => 'wholemodule' }
  s.source_files = "**/*.{h,m,swift}"
end
