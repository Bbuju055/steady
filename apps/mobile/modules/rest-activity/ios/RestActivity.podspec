Pod::Spec.new do |s|
  s.name           = 'RestActivity'
  s.version        = '1.0.0'
  s.summary        = 'Rest timer on the lock screen (Live Activity) and a rest-done alert.'
  s.description    = 'Starts, updates and ends the Steady rest Live Activity, and schedules the local alert for when rest ends.'
  s.author         = ''
  s.homepage       = 'https://github.com/Bbuju055/steady'
  s.license        = { :type => 'UNLICENSED' }
  s.platforms      = { :ios => '15.1' }
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES', 'SWIFT_COMPILATION_MODE' => 'wholemodule' }
  s.source_files = "**/*.{h,m,swift}"
end
