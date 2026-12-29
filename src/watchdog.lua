-- Stops the music if every AI app that controls Yit has gone away (even if it crashed).
local missed = 0
mp.register_script_message("yit-alive", function() missed = 0 end)
mp.add_periodic_timer(3, function()
    missed = missed + 1
    if missed > 4 then mp.command("quit") end
end)
